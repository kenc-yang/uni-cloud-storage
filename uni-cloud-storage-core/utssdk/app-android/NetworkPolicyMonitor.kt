package uts.sdk.modules.uniCloudStorageCore

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

class NetworkPolicyMonitor(context: Context) {
    private val connectivityManager = context.applicationContext
        .getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    fun isSatisfied(policy: String): Boolean {
        val network = connectivityManager.activeNetwork ?: return false
        val capabilities = connectivityManager.getNetworkCapabilities(network) ?: return false
        if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return false
        return policy != "wifi-only" ||
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    fun awaitSatisfied(
        policy: String,
        isStopped: () -> Boolean,
        onWaiting: () -> Unit
    ): Boolean {
        var waitingReported = false
        while (!isStopped()) {
            if (isSatisfied(policy)) return true
            if (!waitingReported) {
                waitingReported = true
                onWaiting()
            }
            try {
                Thread.sleep(500L)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return false
            }
        }
        return false
    }
}
