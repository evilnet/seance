import Foundation
import Network

/// Says when the phone's connections start going over another network: Wi-Fi
/// to mobile data and back, a VPN, or the first one after none. A socket
/// opened on the old network is usually dead then without a close, so the
/// page asks each of its own for an answer (client/js/native.ts).
final class NetworkChange {
    private let monitor = NWPathMonitor()

    /// `changed` is called on the main queue.
    init(changed: @escaping () -> Void) {
        var started = false
        var current: String?

        monitor.pathUpdateHandler = { path in
            // In order of preference: the first is what a new connection gets.
            let next = path.status == .satisfied ? path.availableInterfaces.first?.name : nil
            // The first path is the one the app started on.
            if started, let next, next != current {
                changed()
            }
            started = true
            current = next
        }
        monitor.start(queue: .main)
    }

    deinit {
        monitor.cancel()
    }
}
