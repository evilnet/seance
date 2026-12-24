package chat.seance.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network

/**
 * Says when the phone's connections start going over another network: Wi-Fi
 * to mobile data and back, a VPN, or the first one after none. A socket
 * opened on the old network is usually dead then without a close, so the
 * page asks each of its own for an answer (client/js/native.ts).
 */
class NetworkChange(context: Context, private val changed: () -> Unit) {
    private val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private var current: Network? = connectivity.activeNetwork

    private val callback = object : ConnectivityManager.NetworkCallback() {
        /** Also called once at registration, for the network already in use. */
        override fun onAvailable(network: Network) {
            if (network != current) {
                current = network
                changed()
            }
        }

        /** No network is left; the same one may come back. */
        override fun onLost(network: Network) {
            current = null
        }
    }

    init {
        // Some Android versions refuse now and then with a SecurityException:
        // the app then goes without these events, not without its plugins.
        runCatching { connectivity.registerDefaultNetworkCallback(callback) }
    }

    /** Throws for a callback that was never registered. */
    fun destroy() {
        runCatching { connectivity.unregisterNetworkCallback(callback) }
    }
}
