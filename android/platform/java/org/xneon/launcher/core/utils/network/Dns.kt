package org.xneon.launcher.core.utils.network

import android.net.ConnectivityManager
import org.xneon.launcher.core.context.GlobalContext

fun getSystemDnsServerAddresses(): List<String>? {
    val manager = GlobalContext.getSystemService(ConnectivityManager::class.java)
    return manager.getLinkProperties(manager.activeNetwork)?.dnsServers?.mapNotNull { it.hostAddress }
}
