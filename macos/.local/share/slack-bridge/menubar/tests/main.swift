// Tests for Bridge.swift, against a stand-in for slack-bridge. Run test.sh.

import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String) {
  print("\(ok ? "ok  " : "FAIL") \(what)")
  if !ok { failures += 1 }
}

// Short, because a socket's path has to fit in 104 bytes.
let dir = URL(fileURLWithPath: "/tmp/sbm-\(getpid())")
let files = FileManager.default
try files.createDirectory(at: dir, withIntermediateDirectories: true)
func write(_ name: String, _ text: String) throws {
  try text.write(to: dir.appendingPathComponent(name), atomically: true, encoding: .utf8)
}

var bridge = Bridge(state: dir, plist: dir.appendingPathComponent("agent.plist"))

// Status
check(bridge.status() == .stopped, "no socket: stopped")
let node = Process()
node.executableURL = URL(fileURLWithPath: "/usr/bin/env")
node.arguments = [
  "node", "-e",
  "require('net').createServer(c => c.end(String(process.pid))).listen(process.argv[1])",
  dir.appendingPathComponent("lock.sock").path, "--rtm",
]
try node.run()
var pid: Int32?
for _ in 0..<50 where pid == nil {
  usleep(100_000)
  pid = bridge.runningPid()
}
check(pid != nil, "the socket answers with a pid")
try write("slack-bridge.log", "T listening for x\n")
check(bridge.status() == .connecting(pid: pid ?? 0), "started, not connected yet")
try write("slack-bridge.log", "T listening for x\nT connected\nT C1:2 answered\n")
check(bridge.status() == .running(pid: pid ?? 0), "connected")
check(bridge.usesRTM(pid: pid ?? 0) == true, "sees --rtm")
check(bridge.usesRTM(pid: getpid()) == false, "sees its absence")
kill(pid ?? node.processIdentifier, SIGKILL)
node.waitUntilExit()
check(bridge.status() == .stopped, "a socket left by a killed bridge: stopped")

check(
  !Bridge.isConnected(log: "T connected\nT connection failed (x), retrying in 1s"),
  "a lost connection")
check(!Bridge.isConnected(log: "T connected\nT woke from sleep, reconnecting"), "after sleep")
check(Bridge.isConnected(log: "T C1:2 failed: not connected\n"), "other messages don't count")

// Sessions
check(bridge.sessions().isEmpty, "no sessions file")
try write(
  "sessions.json",
  """
  {"sessions": {
    "C1:100.5": {"id": "old", "cwd": "/a"},
    "C1:200.5/pi": {"id": "new", "cwd": "/it's", "agent": "pi", "last_ts": "300.5"},
    "C1:400.5/pi": {"agent": "pi"}
  }}
  """)
let sessions = bridge.sessions()
check(sessions.map(\.agent) == ["pi", "claude"], "newest first, without unstarted ones")
check(sessions.first?.thread == "C1:200.5", "thread without the agent")
check(
  sessions.first?.resume == "cd '/it'\\''s' && pi --session 'new'", "resume command is quoted")

// Actions
try write(
  "fake",
  """
  #!/bin/bash
  echo "$*" >> \(dir.path)/calls
  [[ $1 == start && -e \(dir.path)/broken ]] || exit 0
  echo "slack-bridge: it did not start:" >&2
  echo "why" >&2
  exit 1
  """)
try files.setAttributes(
  [.posixPermissions: 0o755], ofItemAtPath: dir.appendingPathComponent("fake").path)
bridge.command = dir.appendingPathComponent("fake").path
func calls(_ action: Action, rtm: Bool = false) -> [String] {
  let log = dir.appendingPathComponent("calls")
  try? files.removeItem(at: log)
  check(bridge.perform(action, rtm: rtm) == nil, "\(action) succeeds")
  let text = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
  return text.split(separator: "\n").map(String.init)
}
check(calls(.start) == ["start"], "start")
check(calls(.restart, rtm: true) == ["stop", "start --rtm"], "restart keeps --rtm")
check(calls(.enableAtLogin, rtm: true) == ["stop", "install --rtm"], "start at login")
check(calls(.disableAtLogin) == ["uninstall"], "stays stopped when it was stopped")
check(
  bridge.script(.disableAtLogin, rtm: true, running: true).hasSuffix("start --rtm"),
  "keeps running when it was running")
try write("agent.plist", "")
check(calls(.start) == ["stop", "install"], "start with a LaunchAgent")
check(calls(.restart) == ["stop", "install"], "restart with a LaunchAgent")
try files.removeItem(at: dir.appendingPathComponent("agent.plist"))
try write("broken", "")
check(
  bridge.perform(.start, rtm: false) == "slack-bridge: it did not start:\nwhy",
  "a failure shows only slack-bridge's message")

try? files.removeItem(at: dir)
print(failures == 0 ? "all passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
