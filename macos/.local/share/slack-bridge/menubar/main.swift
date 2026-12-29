// Slack Bridge.app: a menu bar item that shows whether slack-bridge is running,
// and starts and stops it. Build it with build.sh.

import AppKit
import ServiceManagement

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private let bridge = Bridge.standard()
  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private let queue = DispatchQueue(label: "status")
  private var status = Status.stopped
  private var busy: String?  // what is being done, such as "Starting…"
  private var seenPid: Int32?

  // Remembered, because a stopped bridge doesn't say how it last connected.
  private var rtm: Bool {
    get { UserDefaults.standard.bool(forKey: "rtm") }
    set { UserDefaults.standard.set(newValue, forKey: "rtm") }
  }

  func applicationDidFinishLaunching(_: Notification) {
    let menu = NSMenu()
    menu.autoenablesItems = false
    menu.delegate = self
    item.menu = menu
    showStatus()
    refresh()
    let timer = Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.refresh() }
    timer.tolerance = 1
    RunLoop.main.add(timer, forMode: .common)
  }

  // MARK: Status

  private func refresh() {
    queue.async { [self] in
      let now = bridge.status()
      let mode = now.pid.flatMap { bridge.usesRTM(pid: $0) }
      DispatchQueue.main.async { [self] in
        status = now
        // Only for a new process, so that it can't undo a change of the setting.
        if let pid = now.pid, pid != seenPid, let mode {
          seenPid = pid
          rtm = mode
        }
        showStatus()
      }
    }
  }

  private var statusText: String {
    if let busy { return busy }
    switch status {
    case .stopped: return "Stopped"
    case .gaveUp: return "Stopped after an error; see the log"
    case .connecting(let pid): return "Connecting to Slack… (pid \(pid))"
    case .running(let pid): return "Running (pid \(pid))"
    }
  }

  private func showStatus() {
    let symbol: String
    switch status {
    case _ where busy != nil: symbol = "ellipsis.bubble"
    case .running: symbol = "bubble.left.and.bubble.right.fill"
    case .connecting: symbol = "ellipsis.bubble"
    case .gaveUp: symbol = "exclamationmark.bubble"
    case .stopped: symbol = "bubble.left.and.bubble.right"
    }
    let text = "Slack Bridge: \(statusText)"
    item.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: text)
    item.button?.appearsDisabled = busy == nil && status == .stopped
    item.button?.toolTip = text
  }

  // MARK: Menu

  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    let running = status.pid != nil
    let idle = busy == nil

    add(to: menu, statusText, nil)
    menu.addItem(.separator())
    add(to: menu, "Start", #selector(start), enabled: idle && !running)
    // Also when it gave up: that unloads the LaunchAgent.
    add(to: menu, "Stop", #selector(stop), enabled: idle && status != .stopped)
    add(to: menu, "Restart", #selector(restart), enabled: idle && running)
    menu.addItem(.separator())
    add(
      to: menu, "Start Bridge at Login", #selector(toggleBridgeAtLogin), enabled: idle,
      on: bridge.startsAtLogin)
    add(
      to: menu, "Use Browser Session (--rtm)", #selector(toggleRTM), enabled: idle, on: rtm)
    menu.addItem(.separator())
    addSessions(to: menu)
    add(to: menu, "Open Log", #selector(openLog))
    menu.addItem(.separator())
    add(
      to: menu, "Open This Menu at Login", #selector(toggleMenuAtLogin),
      on: SMAppService.mainApp.status == .enabled)
    add(to: menu, "Quit Menu (Bridge Keeps Its State)", #selector(quit))
  }

  func menuWillOpen(_: NSMenu) { refresh() }

  @discardableResult
  private func add(
    to menu: NSMenu, _ title: String, _ action: Selector?, enabled: Bool = true, on: Bool = false
  ) -> NSMenuItem {
    let entry = NSMenuItem(title: title, action: action, keyEquivalent: "")
    entry.target = self
    entry.isEnabled = enabled && action != nil
    entry.state = on ? .on : .off
    menu.addItem(entry)
    return entry
  }

  private func addSessions(to menu: NSMenu) {
    let sessions = bridge.sessions().prefix(15)
    let parent = add(to: menu, "Copy Resume Command", nil)
    parent.isEnabled = !sessions.isEmpty
    let submenu = NSMenu()
    submenu.autoenablesItems = false
    for session in sessions {
      let when = session.lastUsed.formatted(date: .abbreviated, time: .shortened)
      let entry = add(to: submenu, "\(when) · \(session.agent)", #selector(copyResume))
      entry.representedObject = session.resume
      entry.toolTip = session.thread
    }
    parent.submenu = submenu
  }

  // MARK: Actions

  private func perform(_ action: Action, _ text: String) {
    guard busy == nil else { return }
    busy = text
    showStatus()
    let mode = rtm
    DispatchQueue.global().async { [self] in
      let failure = bridge.perform(action, rtm: mode)
      DispatchQueue.main.async { [self] in
        busy = nil
        refresh()
        if let failure { alert("Slack Bridge", failure) }
      }
    }
  }

  private func alert(_ title: String, _ text: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = text
    NSApp.activate(ignoringOtherApps: true)
    alert.runModal()
  }

  @objc private func start() { perform(.start, "Starting…") }
  @objc private func stop() { perform(.stop, "Stopping…") }
  @objc private func restart() { perform(.restart, "Restarting…") }

  @objc private func toggleBridgeAtLogin() {
    if bridge.startsAtLogin {
      perform(.disableAtLogin, "Removing the LaunchAgent…")
    } else {
      perform(.enableAtLogin, "Installing the LaunchAgent…")
    }
  }

  @objc private func toggleRTM() {
    rtm.toggle()
    if status.pid != nil { restart() }
  }

  @objc private func toggleMenuAtLogin() {
    do {
      if SMAppService.mainApp.status == .enabled {
        try SMAppService.mainApp.unregister()
      } else {
        try SMAppService.mainApp.register()
      }
    } catch {
      alert("Could not change the login item", error.localizedDescription)
    }
  }

  @objc private func openLog() {
    guard FileManager.default.fileExists(atPath: bridge.log.path) else {
      return alert("No log yet", "It is written when the bridge runs in the background.")
    }
    NSWorkspace.shared.open(bridge.log)
  }

  @objc private func copyResume(_ sender: NSMenuItem) {
    guard let command = sender.representedObject as? String else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(command, forType: .string)
  }

  @objc private func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
