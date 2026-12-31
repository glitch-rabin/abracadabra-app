import AppKit
import CoreGraphics

// Test helper: looks at the screen from the outside, the way the Dock does.
// It needs no special permission (it never reads window titles or pixels).
//   windows list        one line per normal window on screen: window-id  pid  app
//   windows front       pid of the app in front
//   windows hide PID    hide that app (like Cmd+H)
//   windows quit PID    ask that app to quit

let arguments = Array(CommandLine.arguments.dropFirst())
let pid = pid_t(arguments.dropFirst().first ?? "") ?? 0

switch arguments.first ?? "" {
case "list":
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for window in all {
        guard window[kCGWindowLayer as String] as? Int == 0 else { continue }
        let bounds = window[kCGWindowBounds as String] as? [String: Double] ?? [:]
        guard bounds["Width"] ?? 0 >= 200, bounds["Height"] ?? 0 >= 200 else { continue }
        let owner = (window[kCGWindowOwnerName as String] as? String ?? "?").replacingOccurrences(of: " ", with: "_")
        print(window[kCGWindowNumber as String] as? Int ?? 0, window[kCGWindowOwnerPID as String] as? Int ?? 0, owner)
    }
case "front":
    print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
case "hide":
    exit(NSRunningApplication(processIdentifier: pid)?.hide() == true ? 0 : 1)
case "quit":
    exit(NSRunningApplication(processIdentifier: pid)?.terminate() == true ? 0 : 1)
default:
    print("usage: windows list | front | hide PID | quit PID")
    exit(2)
}
