import AppKit
import UserNotifications

/// Desktop alerts through the Mac's own notifications. The first time you turn alerts on,
/// macOS asks you whether abracadabra may send them.
@MainActor
final class SystemAlerts: NSObject, Alerts, UNUserNotificationCenterDelegate {
    var opened: () -> Void = {}
    private let center = UNUserNotificationCenter.current()

    override init() {
        super.init()
        center.delegate = self
    }

    func state() async -> String {
        switch await center.notificationSettings().authorizationStatus {
        case .authorized, .provisional: return "granted"
        case .denied: return "denied"
        default: return "default"
        }
    }

    func ask() async -> String {
        _ = try? await center.requestAuthorization(options: [.alert])
        return await state()
    }

    func show(title: String, body: String, tag: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        // The same tag replaces the alert before it, so one chat does not stack up a pile of them.
        center.add(UNNotificationRequest(identifier: tag.isEmpty ? UUID().uuidString : tag, content: content, trigger: nil))
    }

    // Show the alert even when abracadabra is the app in front: its window may be closed or minimized.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        await MainActor.run { self.opened() }
    }
}
