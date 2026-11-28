package com.netradar.companion

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult as BleScanResult
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.wifi.ScanResult
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.CellInfo
import android.telephony.CellInfoGsm
import android.telephony.CellInfoLte
import android.telephony.CellInfoNr
import android.telephony.CellInfoWcdma
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class NetworkScanner(private val context: Context) {

    data class ScanOutput(
        val payload: JSONObject,
        val wifiCount: Int,
        val cellCount: Int,
        val btCount: Int,
        val errors: List<String>,
        val hasLocation: Boolean
    )

    fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }

    fun getPermissionSummary(): Map<String, Boolean> {
        val map = linkedMapOf<String, Boolean>()
        map["fineLocation"] = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        map["wifiState"] = hasPermission(Manifest.permission.ACCESS_WIFI_STATE)
        map["readPhoneState"] = hasPermission(Manifest.permission.READ_PHONE_STATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            map["nearbyWifiDevices"] = hasPermission(Manifest.permission.NEARBY_WIFI_DEVICES)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            map["bluetoothScan"] = hasPermission(Manifest.permission.BLUETOOTH_SCAN)
            map["bluetoothConnect"] = hasPermission(Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            map["bluetoothLegacy"] = hasPermission(Manifest.permission.BLUETOOTH)
        }
        return map
    }

    fun performRealScan(deviceId: String): ScanOutput {
        val errors = mutableListOf<String>()
        val permissions = getPermissionSummary()

        val location = acquireRealLocation(errors)
        val wifiArray = scanRealWifi(errors)
        val cellArray = scanRealCellular(errors)
        val btArray = scanRealBluetooth(errors)

        val payload = JSONObject().apply {
            put("deviceId", deviceId)
            put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("scannedAt", System.currentTimeMillis())

            if (location != null) {
                put("location", JSONObject().apply {
                    put("lat", location.latitude)
                    put("lng", location.longitude)
                    put("accuracy", location.accuracy.toDouble())
                })
            } else {
                put("location", JSONObject.NULL)
            }

            put("permissions", JSONObject().apply {
                for ((k, v) in permissions) put(k, v)
            })
            put("errors", JSONArray(errors))
            put("wifi", wifiArray)
            put("cellular", cellArray)
            put("bluetooth", btArray)
        }

        return ScanOutput(
            payload = payload,
            wifiCount = wifiArray.length(),
            cellCount = cellArray.length(),
            btCount = btArray.length(),
            errors = errors,
            hasLocation = location != null
        )
    }

    @SuppressLint("MissingPermission")
    private fun acquireRealLocation(errors: MutableList<String>): Location? {
        val hasFine = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        val hasCoarse = hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (!hasFine && !hasCoarse) {
            errors.add("Location permission not granted.")
            return null
        }
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null) {
            errors.add("LocationManager unavailable.")
            return null
        }

        val providers = listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER
        )
        var best: Location? = null
        for (p in providers) {
            if (!runCatching { lm.isProviderEnabled(p) }.getOrDefault(false)) continue
            val candidate = runCatching { lm.getLastKnownLocation(p) }.getOrNull()
            if (candidate != null && (best == null || candidate.time > best.time)) {
                best = candidate
            }
        }
        if (best == null) {
            errors.add("No GPS fix available yet. Enable Location Services outdoors or check GPS.")
        }
        return best
    }

    @SuppressLint("MissingPermission")
    private fun scanRealWifi(errors: MutableList<String>): JSONArray {
        val arr = JSONArray()
        val hasLoc = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        val hasNearby = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            hasPermission(Manifest.permission.NEARBY_WIFI_DEVICES)
        } else true

        if (!hasLoc && !hasNearby) {
            errors.add("Wi-Fi scan skipped: Location permission denied.")
            return arr
        }

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val isLocEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lm?.isLocationEnabled == true
        } else {
            lm?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true ||
                lm?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) == true
        }
        if (!isLocEnabled) {
            errors.add("Wi-Fi scan failed: Location Services are turned OFF in Android settings.")
            return arr
        }

        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        if (wm == null) {
            errors.add("WifiManager unavailable on this device.")
            return arr
        }

        if (!wm.isWifiEnabled) {
            errors.add("Wi-Fi is turned off on device.")
            return arr
        }

        val latch = CountDownLatch(1)
        var scanSucceeded = false
        val wifiReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action == WifiManager.SCAN_RESULTS_AVAILABLE_ACTION) {
                    scanSucceeded = intent.getBooleanExtra(WifiManager.EXTRA_RESULTS_UPDATED, false)
                    latch.countDown()
                }
            }
        }

        val registered = runCatching {
            context.registerReceiver(
                wifiReceiver,
                IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
            )
            true
        }.getOrDefault(false)

        @Suppress("DEPRECATION")
        val started = runCatching { wm.startScan() }.getOrDefault(false)
        if (!started) {
            errors.add("Wi-Fi scan throttled by Android OS (only 4 scans per 2 minutes allowed by system).")
        } else {
            // Wait up to 3500ms for hardware scan results broadcast
            latch.await(3500, TimeUnit.MILLISECONDS)
            if (!scanSucceeded) {
                errors.add("Wi-Fi scan completed with cached/throttled results from OS.")
            }
        }

        if (registered) {
            runCatching { context.unregisterReceiver(wifiReceiver) }
        }

        val results: List<ScanResult> = runCatching { wm.scanResults }.getOrElse {
            errors.add("Failed reading WifiManager.scanResults: ${it.message}")
            emptyList()
        }

        if (results.isEmpty()) {
            errors.add("No nearby Wi-Fi access points detected in range.")
            return arr
        }

        for (sr in results) {
            val bssid = sr.BSSID ?: continue
            val ssid = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                sr.wifiSsid?.toString()?.removeSurrounding("\"") ?: ""
            } else {
                @Suppress("DEPRECATION")
                sr.SSID ?: ""
            }
            val obj = JSONObject().apply {
                put("ssid", ssid.ifBlank { "<Hidden SSID>" })
                put("bssid", bssid)
                put("rssi", sr.level)
                put("frequencyMhz", sr.frequency)
                val ch = frequencyToChannel(sr.frequency)
                if (ch != null) put("channel", ch)
                put("security", sr.capabilities ?: "")
                put("scanTime", System.currentTimeMillis())
            }
            arr.put(obj)
        }
        return arr
    }

    @SuppressLint("MissingPermission")
    private fun scanRealCellular(errors: MutableList<String>): JSONArray {
        val arr = JSONArray()
        if (!hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
            !hasPermission(Manifest.permission.READ_PHONE_STATE)
        ) {
            errors.add("Cellular scan requires Location + Phone State permissions.")
            return arr
        }

        val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        if (tm == null) {
            errors.add("TelephonyManager unavailable.")
            return arr
        }

        val simOperatorName = runCatching { tm.simOperatorName }.getOrDefault("")
            .ifBlank { runCatching { tm.networkOperatorName }.getOrDefault("") }
        val networkTypeLabel = mapNetworkType(runCatching { tm.dataNetworkType }.getOrDefault(TelephonyManager.NETWORK_TYPE_UNKNOWN))

        val cells: List<CellInfo> = runCatching { tm.allCellInfo }.getOrElse {
            errors.add("Failed reading TelephonyManager.allCellInfo: ${it.message}")
            emptyList()
        } ?: emptyList()

        if (cells.isEmpty()) {
            errors.add("No cellular cells reported by TelephonyManager (SIM missing or Airplane Mode).")
            return arr
        }

        for (cell in cells) {
            val obj = JSONObject()
            obj.put("operator", simOperatorName.ifBlank { JSONObject.NULL })
            obj.put("registered", cell.isRegistered)

            when (cell) {
                is CellInfoLte -> {
                    val id = cell.cellIdentity
                    val sig = cell.cellSignalStrength
                    obj.put("generation", "4G LTE")
                    obj.put("radio", "LTE")
                    obj.put("networkType", networkTypeLabel)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        id.mccString?.toIntOrNull()?.let { obj.put("mcc", it) }
                        id.mncString?.toIntOrNull()?.let { obj.put("mnc", it) }
                    }
                    if (id.tac != CellInfo.UNAVAILABLE) obj.put("lac", id.tac)
                    if (id.ci != CellInfo.UNAVAILABLE) obj.put("cellId", id.ci)
                    if (sig.dbm != CellInfo.UNAVAILABLE) obj.put("signalDbm", sig.dbm)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        if (sig.rsrp != CellInfo.UNAVAILABLE) obj.put("rsrp", sig.rsrp)
                        if (sig.rsrq != CellInfo.UNAVAILABLE) obj.put("rsrq", sig.rsrq)
                    }
                    if (id.earfcn != CellInfo.UNAVAILABLE) obj.put("band", "EARFCN ${id.earfcn}")
                }
                is CellInfoWcdma -> {
                    val id = cell.cellIdentity
                    val sig = cell.cellSignalStrength
                    obj.put("generation", "3G UMTS")
                    obj.put("radio", "UMTS")
                    obj.put("networkType", networkTypeLabel)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        id.mccString?.toIntOrNull()?.let { obj.put("mcc", it) }
                        id.mncString?.toIntOrNull()?.let { obj.put("mnc", it) }
                    }
                    if (id.lac != CellInfo.UNAVAILABLE) obj.put("lac", id.lac)
                    if (id.cid != CellInfo.UNAVAILABLE) obj.put("cellId", id.cid)
                    if (sig.dbm != CellInfo.UNAVAILABLE) obj.put("signalDbm", sig.dbm)
                }
                is CellInfoGsm -> {
                    val id = cell.cellIdentity
                    val sig = cell.cellSignalStrength
                    obj.put("generation", "2G GSM")
                    obj.put("radio", "GSM")
                    obj.put("networkType", networkTypeLabel)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        id.mccString?.toIntOrNull()?.let { obj.put("mcc", it) }
                        id.mncString?.toIntOrNull()?.let { obj.put("mnc", it) }
                    }
                    if (id.lac != CellInfo.UNAVAILABLE) obj.put("lac", id.lac)
                    if (id.cid != CellInfo.UNAVAILABLE) obj.put("cellId", id.cid)
                    if (sig.dbm != CellInfo.UNAVAILABLE) obj.put("signalDbm", sig.dbm)
                }
                else -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && cell is CellInfoNr) {
                        val id = cell.cellIdentity as? android.telephony.CellIdentityNr
                        val sig = cell.cellSignalStrength as? android.telephony.CellSignalStrengthNr
                        obj.put("generation", "5G NR")
                        obj.put("radio", "NR")
                        obj.put("networkType", networkTypeLabel)
                        id?.mccString?.toIntOrNull()?.let { obj.put("mcc", it) }
                        id?.mncString?.toIntOrNull()?.let { obj.put("mnc", it) }
                        if (id != null && id.tac != CellInfo.UNAVAILABLE) obj.put("lac", id.tac)
                        if (id != null && id.nci != CellInfo.UNAVAILABLE.toLong()) obj.put("cellId", id.nci)
                        if (sig != null && sig.dbm != CellInfo.UNAVAILABLE) obj.put("signalDbm", sig.dbm)
                        if (sig != null && sig.ssRsrp != CellInfo.UNAVAILABLE) obj.put("rsrp", sig.ssRsrp)
                        if (sig != null && sig.ssRsrq != CellInfo.UNAVAILABLE) obj.put("rsrq", sig.ssRsrq)
                        if (id != null && id.nrarfcn != CellInfo.UNAVAILABLE) obj.put("band", "NR-ARFCN ${id.nrarfcn}")
                    } else {
                        continue
                    }
                }
            }
            val resolvedOp = resolveOperatorName(
                if (obj.has("mcc")) obj.getInt("mcc") else null,
                if (obj.has("mnc")) obj.getInt("mnc") else null,
                simOperatorName
            )
            if (resolvedOp != null) {
                obj.put("operator", resolvedOp)
            }
            arr.put(obj)
        }
        return arr
    }

    @SuppressLint("MissingPermission")
    private fun scanRealBluetooth(errors: MutableList<String>): JSONArray {
        val arr = JSONArray()
        val hasBtPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            hasPermission(Manifest.permission.BLUETOOTH_SCAN) &&
                hasPermission(Manifest.permission.BLUETOOTH_CONNECT) &&
                hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        } else {
            hasPermission(Manifest.permission.BLUETOOTH) &&
                hasPermission(Manifest.permission.BLUETOOTH_ADMIN) &&
                hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        }

        if (!hasBtPerm) {
            errors.add("Bluetooth scan skipped: BLUETOOTH_SCAN / BLUETOOTH_CONNECT permissions not granted.")
            return arr
        }

        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter = btManager?.adapter
        if (adapter == null) {
            errors.add("Bluetooth hardware unsupported on this device.")
            return arr
        }
        if (!adapter.isEnabled) {
            errors.add("Bluetooth is turned off on device.")
            return arr
        }

        val discovered = linkedMapOf<String, JSONObject>()
        val latch = CountDownLatch(1)
        var bleScanFailedCode: Int? = null

        val leScanner = adapter.bluetoothLeScanner
        val leCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: BleScanResult) {
                val dev = result.device ?: return
                val addr = dev.address ?: return
                val name = runCatching { dev.name }.getOrNull()?.trim()
                    ?: result.scanRecord?.deviceName?.trim()
                    ?: ""
                val now = System.currentTimeMillis()
                synchronized(discovered) {
                    discovered[addr] = JSONObject().apply {
                        put("address", addr)
                        if (name.isNotBlank()) put("name", name)
                        put("rssi", result.rssi)
                        put("deviceType", "BLE")
                        put("scanTime", now)
                    }
                }
            }

            override fun onScanFailed(errorCode: Int) {
                bleScanFailedCode = errorCode
                errors.add("BLE scan failed with error code $errorCode")
                latch.countDown()
            }
        }

        val classicReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action == BluetoothDevice.ACTION_FOUND) {
                    val dev: BluetoothDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                    }
                    val rssi = intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
                    val addr = dev?.address ?: return
                    val name = runCatching { dev.name }.getOrNull()?.trim() ?: ""
                    val now = System.currentTimeMillis()
                    if (rssi != Short.MIN_VALUE.toInt()) {
                        synchronized(discovered) {
                            discovered.putIfAbsent(
                                addr,
                                JSONObject().apply {
                                    put("address", addr)
                                    if (name.isNotBlank()) put("name", name)
                                    put("rssi", rssi)
                                    put("deviceType", "Classic")
                                    put("scanTime", now)
                                }
                            )
                        }
                    }
                }
            }
        }

        val classicRegistered = runCatching {
            context.registerReceiver(classicReceiver, IntentFilter(BluetoothDevice.ACTION_FOUND))
            adapter.startDiscovery()
            true
        }.getOrDefault(false)

        val leStarted = runCatching {
            leScanner?.startScan(leCallback)
            true
        }.getOrDefault(false)

        Handler(Looper.getMainLooper()).postDelayed({ latch.countDown() }, 3000)
        latch.await(3500, TimeUnit.MILLISECONDS)

        if (leStarted) {
            runCatching { leScanner?.stopScan(leCallback) }
        }
        if (classicRegistered) {
            runCatching { adapter.cancelDiscovery() }
            runCatching { context.unregisterReceiver(classicReceiver) }
        }

        synchronized(discovered) {
            for (obj in discovered.values) arr.put(obj)
        }

        if (arr.length() == 0 && bleScanFailedCode == null) {
            errors.add("No nearby Bluetooth devices discovered in range during scan.")
        }
        return arr
    }

    private fun frequencyToChannel(freqMhz: Int): Int? {
        return when {
            freqMhz in 2412..2472 -> (freqMhz - 2407) / 5
            freqMhz == 2484 -> 14
            freqMhz in 5160..5885 -> (freqMhz - 5000) / 5
            freqMhz in 5955..7115 -> (freqMhz - 5950) / 5
            else -> null
        }
    }

    private fun mapNetworkType(type: Int): String {
        return when (type) {
            TelephonyManager.NETWORK_TYPE_NR -> "5G NR"
            TelephonyManager.NETWORK_TYPE_LTE -> "4G LTE"
            TelephonyManager.NETWORK_TYPE_HSPAP,
            TelephonyManager.NETWORK_TYPE_HSPA,
            TelephonyManager.NETWORK_TYPE_HSDPA,
            TelephonyManager.NETWORK_TYPE_HSUPA,
            TelephonyManager.NETWORK_TYPE_UMTS -> "3G UMTS"
            TelephonyManager.NETWORK_TYPE_EDGE,
            TelephonyManager.NETWORK_TYPE_GPRS -> "2G GSM"
            else -> "Cellular"
        }
    }

    private fun resolveOperatorName(mcc: Int?, mnc: Int?, simFallback: String): String? {
        if (mcc != null && mnc != null) {
            val key = "$mcc:${mnc.toString().padStart(2, '0')}"
            val rawKey = "$mcc:$mnc"
            val known = when {
                key in setOf(
                    "405:840", "405:854", "405:855", "405:856", "405:857", "405:858",
                    "405:859", "405:860", "405:861", "405:862", "405:863", "405:864",
                    "405:865", "405:866", "405:867", "405:868", "405:869", "405:870",
                    "405:871", "405:872", "405:873", "405:874"
                ) || rawKey == "405:840" -> "Jio"
                key in setOf(
                    "404:02", "404:03", "404:10", "404:16", "404:31", "404:40", "404:45",
                    "404:49", "404:70", "404:90", "404:92", "404:93", "404:94", "404:95",
                    "404:96", "404:97", "404:98", "405:51", "405:52", "405:53", "405:54",
                    "405:55", "405:56"
                ) -> "Airtel"
                key in setOf(
                    "404:01", "404:04", "404:05", "404:07", "404:11", "404:12", "404:13",
                    "404:14", "404:15", "404:19", "404:20", "404:22", "404:24", "404:27",
                    "404:30", "404:43", "404:44", "404:46", "404:56", "404:78", "404:82",
                    "404:84", "404:86", "404:88", "404:89", "405:70"
                ) -> "Vi"
                key in setOf(
                    "404:34", "404:38", "404:51", "404:53", "404:54", "404:55", "404:57",
                    "404:58", "404:59", "404:62", "404:64", "404:66", "404:71", "404:72",
                    "404:73", "404:74", "404:75", "404:76", "404:77", "404:80", "404:81"
                ) -> "BSNL"
                else -> null
            }
            if (known != null) return known
        }
        return simFallback.ifBlank { null }
    }
}
