package com.shoptimemaster.app

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

class AndroidBridge(
    private val activity: MainActivity,
    private val pendingGoogleTokensProvider: () -> String,
    private val pendingGoogleTokensConsumer: () -> Unit
) {
    private val notifCounter = AtomicInteger(4000)

    @JavascriptInterface
    fun isNativeApp(): Boolean = true

    @JavascriptInterface
    fun hasNativeBackgroundService(): Boolean = true

    @JavascriptInterface
    fun hasNativeInsetsApplied(): Boolean = true

    @JavascriptInterface
    fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
            activity.runOnUiThread {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    1002
                )
            }
        }
    }

    @JavascriptInterface
    fun hasBackgroundLocationPermission(): Boolean {
        val hasFine = ContextCompat.checkSelfPermission(
            activity,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            hasFine && ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            hasFine
        }
    }

    @JavascriptInterface
    fun requestBackgroundLocationPermission() {
        activity.runOnUiThread {
            val hasFine = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasFine) {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    ),
                    1001
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !hasBackgroundLocationPermission()) {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION),
                    1003
                )
            }
        }
    }

    @JavascriptInterface
    fun isLocationEnabled(): Boolean {
        val lm = activity.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        return try {
            LocationManagerCompat.isLocationEnabled(lm)
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun isNetworkAvailable(): Boolean {
        val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        return try {
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun isLastLocationMocked(): Boolean {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        val lastMockMs = prefs.getLong(ShopLocationService.KEY_LAST_MOCK_MS, 0L)
        if (lastMockMs <= 0L) return false
        val ageMs = System.currentTimeMillis() - lastMockMs
        return ageMs in 0L..120_000L
    }

    @JavascriptInterface
    fun getLastValidLocationMs(): Double {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(ShopLocationService.KEY_LAST_VALID_LOC_MS, 0L).toDouble()
    }

    @JavascriptInterface
    fun openLocationSettings() {
        activity.runOnUiThread {
            try {
                val intent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
            } catch (_: Exception) {
                openAppSettings()
            }
        }
    }

    @JavascriptInterface
    fun openAppSettings() {
        activity.runOnUiThread {
            try {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${activity.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
            } catch (_: Exception) {
            }
        }
    }

    @JavascriptInterface
    fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isIgnoringBatteryOptimizations(activity.packageName)
    }

    @JavascriptInterface
    fun requestIgnoreBatteryOptimizations() {
        if (isIgnoringBatteryOptimizations()) return
        activity.runOnUiThread {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:${activity.packageName}")
                }
                activity.startActivity(intent)
            } catch (_: Exception) {
                try {
                    activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                } catch (_: Exception) {
                }
            }
        }
    }

    @JavascriptInterface
    fun showNotification(
        title: String,
        body: String,
        severity: String?,
        isUrgent: Boolean
    ): Boolean {
        if (!hasNotificationPermission()) return false
        ShopLocationService.ensureChannels(activity)
        val mgr = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val openIntent = Intent(activity, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            activity,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val urgent = isUrgent || severity == "urgent"
        val channelId = if (urgent) {
            ShopLocationService.CHANNEL_FACE_ALARM
        } else {
            ShopLocationService.CHANNEL_ALERTS
        }
        val prio = if (urgent) {
            NotificationCompat.PRIORITY_MAX
        } else {
            NotificationCompat.PRIORITY_DEFAULT
        }

        val builder = NotificationCompat.Builder(activity, channelId)
            .setSmallIcon(R.drawable.ic_notif_shop)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(prio)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(pi)

        if (urgent) {
            builder
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVibrate(ShopLocationService.ALARM_VIBRATION_PATTERN)
                .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_LIGHTS)
        } else if (severity == "warning") {
            builder.setVibrate(longArrayOf(0L, 280L, 100L, 280L))
        }

        mgr.notify(notifCounter.incrementAndGet(), builder.build())
        if (urgent) {
            ShopLocationService.triggerStrongVibration(activity)
        }
        return true
    }

    @JavascriptInterface
    fun recordFaceVerified(timestampMs: Double) {
        val ts = if (timestampMs > 0.0) timestampMs.toLong() else System.currentTimeMillis()
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putLong(ShopLocationService.KEY_LAST_FACE_VERIFIED_MS, ts)
            .remove(ShopLocationService.KEY_LAST_FACE_ALERT_MS)
            .apply()
    }

    @JavascriptInterface
    fun getLastFaceVerifiedMs(): Double {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(ShopLocationService.KEY_LAST_FACE_VERIFIED_MS, 0L).toDouble()
    }

    @JavascriptInterface
    fun startDutyForegroundService(
        shopName: String,
        employeeName: String,
        checkInMs: Double,
        shopLat: Double,
        shopLng: Double,
        radiusMeters: Int
    ): Boolean {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(ShopLocationService.KEY_DUTY_ACTIVE, true)
            .putString(ShopLocationService.KEY_SHOP_NAME, shopName)
            .putString(ShopLocationService.KEY_EMP_NAME, employeeName)
            .putLong(ShopLocationService.KEY_CHECKIN_MS, checkInMs.toLong())
            .putLong(ShopLocationService.KEY_LAST_FACE_VERIFIED_MS, checkInMs.toLong())
            .remove(ShopLocationService.KEY_LAST_FACE_ALERT_MS)
            .putLong(ShopLocationService.KEY_SHOP_LAT_BITS, java.lang.Double.doubleToRawLongBits(shopLat))
            .putLong(ShopLocationService.KEY_SHOP_LNG_BITS, java.lang.Double.doubleToRawLongBits(shopLng))
            .putInt(ShopLocationService.KEY_RADIUS_M, radiusMeters.coerceAtLeast(5))
            .apply()

        val intent = Intent(activity, ShopLocationService::class.java).apply {
            action = ShopLocationService.ACTION_START
        }
        return try {
            ContextCompat.startForegroundService(activity, intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun setAutoReentryWatch(enabled: Boolean) {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(ShopLocationService.KEY_WATCH_CHECKIN, enabled).apply()
        val isDuty = prefs.getBoolean(ShopLocationService.KEY_DUTY_ACTIVE, false)
        if (!isDuty && !enabled) {
            val stopIntent = Intent(activity, ShopLocationService::class.java).apply {
                action = ShopLocationService.ACTION_STOP
            }
            try {
                activity.startService(stopIntent)
            } catch (_: Exception) {
            }
        }
    }

    @JavascriptInterface
    fun startGeofenceStandbyService(
        shopName: String,
        employeeName: String,
        shopLat: Double,
        shopLng: Double,
        radiusMeters: Int
    ): Boolean {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(ShopLocationService.KEY_DUTY_ACTIVE, false)
            .putBoolean(ShopLocationService.KEY_WATCH_CHECKIN, true)
            .putString(ShopLocationService.KEY_SHOP_NAME, shopName)
            .putString(ShopLocationService.KEY_EMP_NAME, employeeName)
            .putLong(ShopLocationService.KEY_SHOP_LAT_BITS, java.lang.Double.doubleToRawLongBits(shopLat))
            .putLong(ShopLocationService.KEY_SHOP_LNG_BITS, java.lang.Double.doubleToRawLongBits(shopLng))
            .putInt(ShopLocationService.KEY_RADIUS_M, radiusMeters.coerceAtLeast(5))
            .apply()

        val intent = Intent(activity, ShopLocationService::class.java).apply {
            action = ShopLocationService.ACTION_START_STANDBY
        }
        return try {
            ContextCompat.startForegroundService(activity, intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun updateDutyForegroundStatus(statusText: String) {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(ShopLocationService.KEY_STATUS_TEXT, statusText).apply()
        val isDuty = prefs.getBoolean(ShopLocationService.KEY_DUTY_ACTIVE, false)
        val isWatch = prefs.getBoolean(ShopLocationService.KEY_WATCH_CHECKIN, false)
        if (!isDuty && !isWatch) return
        val intent = Intent(activity, ShopLocationService::class.java).apply {
            action = ShopLocationService.ACTION_UPDATE_STATUS
        }
        try {
            ContextCompat.startForegroundService(activity, intent)
        } catch (_: Exception) {
        }
    }

    @JavascriptInterface
    fun stopDutyForegroundService() {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(ShopLocationService.KEY_DUTY_ACTIVE, false)
            .putBoolean(ShopLocationService.KEY_WATCH_CHECKIN, false)
            .remove(ShopLocationService.KEY_LAST_DIST_M)
            .apply()
        val intent = Intent(activity, ShopLocationService::class.java).apply {
            action = ShopLocationService.ACTION_STOP
        }
        try {
            activity.startService(intent)
        } catch (_: Exception) {
        }
    }

    @JavascriptInterface
    fun consumePendingNativeEventsJson(): String {
        val prefs = activity.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(ShopLocationService.KEY_PENDING_EVENTS, "[]") ?: "[]"
        if (raw != "[]") {
            prefs.edit().putString(ShopLocationService.KEY_PENDING_EVENTS, "[]").apply()
        }
        return raw
    }

    @JavascriptInterface
    fun openAuthInBrowser(url: String): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun consumePendingGoogleTokens(): String {
        val raw = pendingGoogleTokensProvider()
        if (raw.isNotEmpty()) {
            pendingGoogleTokensConsumer()
        }
        return raw
    }

    @JavascriptInterface
    fun saveDownloadFile(filename: String, mimeType: String, content: String): Boolean {
        val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val bytes = content.toByteArray(Charsets.UTF_8)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = activity.contentResolver.insert(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    values
                ) ?: return false
                val stream = activity.contentResolver.openOutputStream(uri) ?: return false
                stream.use { out ->
                    out.write(bytes)
                }
                true
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                if (!dir.exists()) dir.mkdirs()
                val file = File(dir, safeName)
                file.writeBytes(bytes)
                true
            }
        } catch (_: Exception) {
            false
        }
    }
}
