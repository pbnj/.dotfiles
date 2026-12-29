// What the menu bar app knows about slack-bridge, and the commands it runs.
// No UI here, so tests/main.swift can check it.

import Foundation

struct Session: Equatable {
  let thread: String  // CHANNEL:TS
  let agent: String
  let lastUsed: Date
  let resume: String  // the command that reopens it in a terminal
}

enum Status: Equatable {
  case stopped
  case gaveUp  // launchd still has the agent, but it exited for good
  case connecting(pid: Int32)
  case running(pid: Int32)

  var pid: Int32? {
    switch self {
    case .stopped, .gaveUp: return nil
    case .connecting(let pid), .running(let pid): return pid
    }
  }
}

enum Action {
  case start, stop, restart, enableAtLogin, disableAtLogin
}

struct Bridge {
  // Same label as in slack-bridge.mjs.
  static let label = "com.pbnj.claude-slack-bridge"

  var state: URL
  var plist: URL
  var command = "slack-bridge"

  static func standard() -> Bridge {
    let home = FileManager.default.homeDirectoryForCurrentUser
    let state = ProcessInfo.processInfo.environment["SLACK_BRIDGE_STATE"]
    return Bridge(
      state: state.map { URL(fileURLWithPath: $0) }
        ?? home.appendingPathComponent(".local/state/slack-bridge"),
      plist: home.appendingPathComponent("Library/LaunchAgents/\(label).plist"))
  }

  var log: URL { state.appendingPathComponent("slack-bridge.log") }
  var startsAtLogin: Bool { FileManager.default.fileExists(atPath: plist.path) }

  // MARK: Status

  func status() -> Status {
    guard let pid = runningPid() else {
      return startsAtLogin && agentLoaded() ? .gaveUp : .stopped
    }
    return Bridge.isConnected(log: logTail()) ? .running(pid: pid) : .connecting(pid: pid)
  }

  // The bridge holds lock.sock while it runs, and answers with its pid.
  func runningPid() -> Int32? {
    let path = state.appendingPathComponent("lock.sock").path
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard path.utf8.count < capacity else { return nil }
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path.utf8) }

    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    var timeout = timeval(tv_sec: 2, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
    let connected = withUnsafePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
      }
    }
    guard connected == 0 else { return nil }

    var answer = ""
    var buffer = [UInt8](repeating: 0, count: 32)
    while true {
      let n = read(fd, &buffer, buffer.count)
      guard n > 0 else { break }
      answer += String(decoding: buffer[..<n], as: UTF8.self)
    }
    return Int32(answer)
  }

  // The latest connection message decides. Without one in the tail, the
  // connection has been quiet for a long time, so it is up.
  static func isConnected(log: String) -> Bool {
    for line in log.split(separator: "\n").reversed() {
      // Drop the timestamp.
      let message = line.split(separator: " ", maxSplits: 1).last ?? ""
      if message == "connected" { return true }
      if message.hasPrefix("connection failed (") || message.hasPrefix("listening for ")
        || message == "woke from sleep, reconnecting"
      {
        return false
      }
    }
    return true
  }

  private func logTail(bytes: UInt64 = 16384) -> String {
    guard let file = try? FileHandle(forReadingFrom: log) else { return "" }
    defer { try? file.close() }
    let size = (try? file.seekToEnd()) ?? 0
    try? file.seek(toOffset: size > bytes ? size - bytes : 0)
    return String(decoding: (try? file.readToEnd()) ?? Data(), as: UTF8.self)
  }

  private func agentLoaded() -> Bool {
    execute("/bin/launchctl", ["print", "gui/\(getuid())/\(Bridge.label)"]).code == 0
  }

  // How the running bridge connects to Slack: true for --rtm.
  func usesRTM(pid: Int32) -> Bool? {
    let ps = execute("/bin/ps", ["-ww", "-o", "args=", "-p", String(pid)])
    guard ps.code == 0 else { return nil }
    return ps.output.split(whereSeparator: \.isWhitespace).contains("--rtm")
  }

  // MARK: Sessions

  func sessions() -> [Session] {
    guard let data = try? Data(contentsOf: state.appendingPathComponent("sessions.json")),
      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let all = root["sessions"] as? [String: [String: Any]]
    else { return [] }
    return all.compactMap { key, s in
      guard let id = s["id"] as? String, let cwd = s["cwd"] as? String else { return nil }
      let agent = s["agent"] as? String ?? "claude"
      let thread = String(key.split(separator: "/")[0])
      let ts = s["last_ts"] as? String ?? thread.split(separator: ":").last.map(String.init)
      let resume = agent == "pi" ? "pi --session" : "claude --resume"
      return Session(
        thread: thread, agent: agent,
        lastUsed: Date(timeIntervalSince1970: ts.flatMap(Double.init) ?? 0),
        resume: "cd \(Bridge.quote(cwd)) && \(resume) \(Bridge.quote(id))")
    }
    .sorted { $0.lastUsed > $1.lastUsed }
  }

  static func quote(_ s: String) -> String {
    "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
  }

  // MARK: Actions

  // With a LaunchAgent, "install" is what starts it under launchd again.
  func script(_ action: Action, rtm: Bool, running: Bool) -> String {
    let flag = rtm ? " --rtm" : ""
    let start = "\(command) start\(flag)"
    let install = "\(command) install\(flag)"
    let stop = "\(command) stop"
    switch action {
    case .start: return startsAtLogin ? "\(stop) && \(install)" : start
    case .stop: return stop
    case .restart: return "\(stop) && \(startsAtLogin ? install : start)"
    case .enableAtLogin: return "\(stop) && \(install)"
    case .disableAtLogin: return "\(command) uninstall" + (running ? " && \(start)" : "")
    }
  }

  // Returns what went wrong, or nil. Takes up to half a minute: slack-bridge
  // waits until it is connected.
  func perform(_ action: Action, rtm: Bool) -> String? {
    let script = script(action, rtm: rtm, running: runningPid() != nil)
    // An interactive login shell, as in the LaunchAgent, so that node, claude
    // and rex are on the PATH.
    let bash =
      ["/opt/homebrew/bin/bash", "/bin/bash"].first {
        FileManager.default.isExecutableFile(atPath: $0)
      } ?? "/bin/bash"
    let result = execute(bash, ["-lic", script])
    return result.code == 0 ? nil : Bridge.errorMessage(result.output)
  }

  // Leaves out what the shell's startup files print.
  static func errorMessage(_ output: String) -> String {
    let lines = output.split(separator: "\n")
    let start = lines.firstIndex { $0.hasPrefix("slack-bridge: ") }
    let message = start.map { lines[$0...] } ?? lines.suffix(5)
    return message.isEmpty ? "slack-bridge failed" : message.joined(separator: "\n")
  }
}

// Output goes through a file: a pipe would stay open for as long as anything
// started in the background holds it.
func execute(_ path: String, _ arguments: [String]) -> (code: Int32, output: String) {
  let file = FileManager.default.temporaryDirectory
    .appendingPathComponent("slack-bridge-menu-\(UUID().uuidString)")
  guard
    FileManager.default.createFile(
      atPath: file.path, contents: nil, attributes: [.posixPermissions: 0o600]),
    let out = try? FileHandle(forWritingTo: file)
  else { return (-1, "cannot write to \(file.path)") }
  defer {
    try? out.close()
    try? FileManager.default.removeItem(at: file)
  }
  let process = Process()
  process.executableURL = URL(fileURLWithPath: path)
  process.arguments = arguments
  process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
  process.standardInput = FileHandle.nullDevice
  process.standardOutput = out
  process.standardError = out
  do { try process.run() } catch { return (-1, error.localizedDescription) }
  process.waitUntilExit()
  let output = (try? Data(contentsOf: file)) ?? Data()
  return (process.terminationStatus, String(decoding: output, as: UTF8.self))
}
