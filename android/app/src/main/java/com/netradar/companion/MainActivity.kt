package com.netradar.companion

import android.Manifest
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.Switch
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var scanner: NetworkScanner
    private lateinit var backendUrlInput: EditText
    private lateinit var permissionStatusText: TextView
    private lateinit var scanLogText: TextView
    private lateinit var btnPermissions: Button
    private lateinit var btnScan: Button
    private lateinit var switchAutoSync: Switch

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var autoSyncRunning = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        updatePermissionDisplay()
    }

    private val autoSyncRunnable = object : Runnable {
        override fun run() {
            if (!autoSyncRunning) return
            runScanAndUpload()
            mainHandler.postDelayed(this, 15_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        scanner = NetworkScanner(this)
        backendUrlInput = findViewById(R.id.backendUrlInput)
        permissionStatusText = findViewById(R.id.permissionStatusText)
        scanLogText = findViewById(R.id.scanLogText)
        btnPermissions = findViewById(R.id.btnPermissions)
        btnScan = findViewById(R.id.btnScan)
        switchAutoSync = findViewById(R.id.switchAutoSync)

        val prefs = getSharedPreferences("netradar_prefs", MODE_PRIVATE)
        backendUrlInput.setText(prefs.getString("backend_url", "http://192.168.1.100:3001"))

        btnPermissions.setOnClickListener { requestAllPermissions() }
        btnScan.setOnClickListener { runScanAndUpload() }

        switchAutoSync.setOnCheckedChangeListener { _, isChecked ->
            autoSyncRunning = isChecked
            mainHandler.removeCallbacks(autoSyncRunnable)
            if (isChecked) {
                mainHandler.post(autoSyncRunnable)
            }
        }

        updatePermissionDisplay()
    }

    private fun requiredPermissions(): Array<String> {
        val list = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.READ_PHONE_STATE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            list.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            list.add(Manifest.permission.BLUETOOTH_SCAN)
            list.add(Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            list.add(Manifest.permission.BLUETOOTH)
            list.add(Manifest.permission.BLUETOOTH_ADMIN)
        }
        return list.toTypedArray()
    }

    private fun requestAllPermissions() {
        permissionLauncher.launch(requiredPermissions())
    }

    private fun updatePermissionDisplay() {
        val summary = scanner.getPermissionSummary()
        val text = summary.entries.joinToString("\n") { (k, v) ->
            val icon = if (v) "GRANTED" else "DENIED"
            "$k: $icon"
        }

        val lm = getSystemService(LOCATION_SERVICE) as? android.location.LocationManager
        val locOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lm?.isLocationEnabled == true
        } else {
            lm?.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) == true
        }

        val wm = applicationContext.getSystemService(WIFI_SERVICE) as? android.net.wifi.WifiManager
        val wifiOn = wm?.isWifiEnabled == true

        val bm = getSystemService(BLUETOOTH_SERVICE) as? android.bluetooth.BluetoothManager
        val btOn = bm?.adapter?.isEnabled == true

        val radiosText = "Hardware Radios:\nLocation Services: ${if (locOn) "ON" else "OFF"}\nWi-Fi: ${if (wifiOn) "ON" else "OFF"}\nBluetooth: ${if (btOn) "ON" else "OFF"}"

        permissionStatusText.text = "$radiosText\n\nPermissions:\n$text"
    }

    private fun runScanAndUpload() {
        val url = backendUrlInput.text.toString().trim()
        getSharedPreferences("netradar_prefs", MODE_PRIVATE)
            .edit()
            .putString("backend_url", url)
            .apply()

        btnScan.isEnabled = false
        scanLogText.text = "Scanning Wi-Fi, Cellular, Bluetooth, and GPS..."

        val deviceId = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
            ?: "android-companion"

        executor.execute {
            val out = scanner.performRealScan(deviceId)
            val upload = if (out.hasLocation) {
                BackendClient.postScan(url, out.payload)
            } else {
                BackendClient.UploadResult(
                    false,
                    0,
                    "Skipped upload: GPS location unavailable (enable Location Services)."
                )
            }

            val ts = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
            val log = buildString {
                appendLine("Last scan: $ts")
                appendLine("Wi-Fi APs: ${out.wifiCount}")
                appendLine("Cellular cells: ${out.cellCount}")
                appendLine("Bluetooth devices: ${out.btCount}")
                appendLine("Upload: ${if (upload.ok) "OK (${upload.statusCode})" else "FAILED - ${upload.message}"}")
                if (out.errors.isNotEmpty()) {
                    appendLine("\nNotices / Errors:")
                    out.errors.forEach { appendLine("• $it") }
                }
            }

            mainHandler.post {
                btnScan.isEnabled = true
                scanLogText.text = log
                updatePermissionDisplay()
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        autoSyncRunning = false
        mainHandler.removeCallbacks(autoSyncRunnable)
        executor.shutdown()
    }
}
