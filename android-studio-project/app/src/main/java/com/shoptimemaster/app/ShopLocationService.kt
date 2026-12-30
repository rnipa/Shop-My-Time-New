package com.shoptimemaster.app

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationAvailability
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

class ShopLocationService : Service() {

    companion object {
        const val PREFS_NAME = "stm_native"
        const val KEY_DUTY_ACTIVE = "duty_active"
        const val KEY_WATCH_CHECKIN = "duty_watch_checkin"
        const val KEY_SHOP_NAME = "duty_shop_name"
        const val KEY_EMP_NAME = "duty_emp_name"
        const val KEY_CHECKIN_MS = "duty_checkin_ms"
        const val KEY_SHOP_LAT_BITS = "duty_shop_lat_bits"
        const val KEY_SHOP_LNG_BITS = "duty_shop_lng_bits"
        const val KEY_RADIUS_M = "duty_radius_m"
        const val KEY_STATUS_TEXT = "duty_status_text"
        const val KEY_LAST_DIST_M = "duty_last_dist_m"
        const val KEY_PENDING_EVENTS = "pending_native_events"
        const val KEY_LAST_VALID_LOC_MS = "duty_last_valid_loc_ms"
        const val KEY_LAST_MOCK_MS = "duty_last_mock_ms"
        const val KEY_GPS_DISABLED_SINCE_MS = "duty_gps_disabled_since_ms"
        const val KEY_LAST_FACE_VERIFIED_MS = "duty_last_face_verified_ms"
        const val KEY_LAST_FACE_ALERT_MS = "duty_last_face_alert_ms"

        const val FACE_CHECK_LIMIT_MS = 3L * 60L * 60L * 1000L
        const val FACE_CHECK_GRACE_MS = 5L * 60L * 1000L
        val ALARM_VIBRATION_PATTERN = longArrayOf(0L, 500L, 150L, 500L, 150L, 500L, 150L, 500L)

        const val ACTION_START = "com.shoptimemaster.app.ACTION_START_DUTY"
        const val ACTION_START_STANDBY = "com.shoptimemaster.app.ACTION_START_STANDBY"
        const val ACTION_UPDATE_STATUS = "com.shoptimemaster.app.ACTION_UPDATE_STATUS"
        const val ACTION_STOP = "com.shoptimemaster.app.ACTION_STOP_DUTY"

        const val CHANNEL_STICKY = "stm_duty_sticky"
        const val CHANNEL_ALERTS = "stm_duty_alerts"
        const val CHANNEL_FACE_ALARM = "stm_face_verify_alarm_v1"
        private const val STICKY_NOTIF_ID = 3001
        private const val ALERT_NOTIF_ID = 3002
        private const val FACE_ALARM_NOTIF_ID = 3003

        fun triggerStrongVibration(context: Context) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator?.vibrate(
                        VibrationEffect.createWaveform(ALARM_VIBRATION_PATTERN, -1)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    val vib = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vib?.vibrate(VibrationEffect.createWaveform(ALARM_VIBRATION_PATTERN, -1))
                    } else {
                        @Suppress("DEPRECATION")
                        vib?.vibrate(ALARM_VIBRATION_PATTERN, -1)
                    }
                }
            } catch (_: Exception) {
            }
        }

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (mgr.getNotificationChannel(CHANNEL_STICKY) == null) {
                val sticky = NotificationChannel(
                    CHANNEL_STICKY,
                    "সক্রিয় ডিউটি ও লোকেশন স্ট্যাটাস",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "অ্যাপ মিনিমাইজ বা বন্ধ থাকলেও উপরের বারে ডিউটি ও জিওফেন্স স্ট্যাটাস দেখায়"
                    setShowBadge(false)
                }
                mgr.createNotificationChannel(sticky)
            }
            if (mgr.getNotificationChannel(CHANNEL_ALERTS) == null) {
                val alerts = NotificationChannel(
                    CHANNEL_ALERTS,
                    "অটো Check-In/Out ও জরুরি নোটিশ",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "দোকানে প্রবেশ, প্রস্থান ও মালিকের জরুরি নোটিশ"
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0L, 280L, 100L, 280L)
                }
                mgr.createNotificationChannel(alerts)
            }
            if (mgr.getNotificationChannel(CHANNEL_FACE_ALARM) == null) {
                val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val audioAttrs = AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .build()
                val faceAlarm = NotificationChannel(
                    CHANNEL_FACE_ALARM,
                    "৩ ঘণ্টা ফেস যাচাই অ্যালার্ম",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "লক স্ক্রিনেও ৩ ঘণ্টা পূর্ণ হলে সাউন্ড ও ভাইব্রেশনে ফেস ভেরিফিকেশন সতর্কতা দেয়"
                    enableVibration(true)
                    vibrationPattern = ALARM_VIBRATION_PATTERN
                    setSound(alarmUri, audioAttrs)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setBypassDnd(true)
                }
                mgr.createNotificationChannel(faceAlarm)
            }
        }
    }

    private lateinit var fusedClient: FusedLocationProviderClient
    private val mainHandler = Handler(Looper.getMainLooper())
    private var locationStarted = false
    private var consecutiveOutsideCount = 0
    private var consecutiveInsideCount = 0

    private val tickerRunnable = object : Runnable {
        override fun run() {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
            val isWatch = prefs.getBoolean(KEY_WATCH_CHECKIN, false)
            if (isDuty || isWatch) {
                checkHardwareLocationState()
                if (isDuty) {
                    checkThreeHourFaceDeadline()
                }
                updateStickyNotification()
                mainHandler.postDelayed(this, 20_000L)
            }
        }
    }

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val loc = result.lastLocation ?: return
            handleLocationUpdate(loc)
        }

        override fun onLocationAvailability(availability: LocationAvailability) {
            if (!availability.isLocationAvailable) {
                checkHardwareLocationState()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannels(this)
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        if (intent?.action == ACTION_STOP) {
            prefs.edit()
                .putBoolean(KEY_DUTY_ACTIVE, false)
                .putBoolean(KEY_WATCH_CHECKIN, false)
                .apply()
            consecutiveOutsideCount = 0
            consecutiveInsideCount = 0
            stopLocationTracking()
            mainHandler.removeCallbacks(tickerRunnable)
            stopServiceForegroundAndSelf()
            return START_NOT_STICKY
        }

        val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
        val isWatch = prefs.getBoolean(KEY_WATCH_CHECKIN, false)
        if (!isDuty && !isWatch && intent?.action != ACTION_START && intent?.action != ACTION_START_STANDBY) {
            stopServiceForegroundAndSelf()
            return START_NOT_STICKY
        }

        val notification = buildStickyNotification()
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && (hasFine || hasCoarse)) {
            try {
                startForeground(
                    STICKY_NOTIF_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                )
            } catch (_: Exception) {
                startForeground(STICKY_NOTIF_ID, notification)
            }
        } else {
            startForeground(STICKY_NOTIF_ID, notification)
        }

        if (intent?.action != ACTION_UPDATE_STATUS) {
            if (intent?.action == ACTION_START) {
                prefs.edit()
                    .putLong(KEY_LAST_VALID_LOC_MS, System.currentTimeMillis())
                    .remove(KEY_GPS_DISABLED_SINCE_MS)
                    .apply()
            }
            startLocationTracking()
        }
        mainHandler.removeCallbacks(tickerRunnable)
        mainHandler.postDelayed(tickerRunnable, 20_000L)
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
        val isWatch = prefs.getBoolean(KEY_WATCH_CHECKIN, false)
        if (isDuty || isWatch) {
            val restartIntent = Intent(applicationContext, ShopLocationService::class.java).apply {
                action = if (isDuty) ACTION_START else ACTION_START_STANDBY
            }
            val piFlags = PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
            val pending = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(applicationContext, 3099, restartIntent, piFlags)
            } else {
                PendingIntent.getService(applicationContext, 3099, restartIntent, piFlags)
            }
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 2000L, pending)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        stopLocationTracking()
        mainHandler.removeCallbacks(tickerRunnable)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun stopServiceForegroundAndSelf() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun startLocationTracking() {
        if (locationStarted) return
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 25_000L)
            .setMinUpdateIntervalMillis(15_000L)
            .setWaitForAccurateLocation(false)
            .build()

        try {
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper())
            locationStarted = true
        } catch (_: SecurityException) {
            locationStarted = false
        }
    }

    private fun stopLocationTracking() {
        if (!locationStarted) return
        try {
            fusedClient.removeLocationUpdates(locationCallback)
        } catch (_: Exception) {
        }
        locationStarted = false
    }

    private fun isMockLocation(loc: Location): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                loc.isMock
            } else {
                @Suppress("DEPRECATION")
                loc.isFromMockProvider
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun checkHardwareLocationState() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
        val isWatch = prefs.getBoolean(KEY_WATCH_CHECKIN, false)
        if (!isDuty && !isWatch) return

        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        val enabled = try {
            LocationManagerCompat.isLocationEnabled(lm)
        } catch (_: Exception) {
            true
        }
        val hasPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (enabled && hasPerm) {
            if (prefs.contains(KEY_GPS_DISABLED_SINCE_MS)) {
                prefs.edit().remove(KEY_GPS_DISABLED_SINCE_MS).apply()
            }
            return
        }

        if (!isDuty) return

        val now = System.currentTimeMillis()
        val disabledSince = prefs.getLong(KEY_GPS_DISABLED_SINCE_MS, 0L)
        if (disabledSince <= 0L) {
            prefs.edit().putLong(KEY_GPS_DISABLED_SINCE_MS, now).apply()
            return
        }

        if (now - disabledSince >= 45_000L) {
            val checkInMs = prefs.getLong(KEY_CHECKIN_MS, now)
            val lastValidMs = max(checkInMs, prefs.getLong(KEY_LAST_VALID_LOC_MS, checkInMs))
            val shopName = prefs.getString(KEY_SHOP_NAME, "Shop") ?: "Shop"
            val shopLat = Double.fromBits(prefs.getLong(KEY_SHOP_LAT_BITS, 0L))
            val shopLng = Double.fromBits(prefs.getLong(KEY_SHOP_LNG_BITS, 0L))

            recordPendingSystemEvent(
                action = "AUTO_CHECKOUT",
                lat = shopLat,
                lng = shopLng,
                timestampMs = lastValidMs,
                reason = "GPS_DISABLED_CHECKOUT"
            )
            showGeofenceAlertNotification(
                title = "⚠️ $shopName — GPS বন্ধ করায় অটো Check-Out",
                body = "ডিউটি চলাকালীন লোকেশন বন্ধ বা অনুমতি বাতিল হওয়ায় শেষ যাচাইকৃত GPS সময়ে Check-Out হয়েছে।"
            )
            prefs.edit()
                .putBoolean(KEY_DUTY_ACTIVE, false)
                .remove(KEY_GPS_DISABLED_SINCE_MS)
                .apply()

            if (!isWatch) {
                stopLocationTracking()
                mainHandler.removeCallbacks(tickerRunnable)
                stopServiceForegroundAndSelf()
            }
        }
    }

    private fun handleLocationUpdate(loc: Location) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
        val isWatch = prefs.getBoolean(KEY_WATCH_CHECKIN, false)
        if (!isDuty && !isWatch) return

        val nowMs = System.currentTimeMillis()
        if (isMockLocation(loc)) {
            prefs.edit().putLong(KEY_LAST_MOCK_MS, nowMs).apply()
            if (isDuty) {
                val shopName = prefs.getString(KEY_SHOP_NAME, "Shop") ?: "Shop"
                val checkInMs = prefs.getLong(KEY_CHECKIN_MS, nowMs)
                val lastValidMs = max(checkInMs, prefs.getLong(KEY_LAST_VALID_LOC_MS, checkInMs))
                recordPendingEvent("AUTO_CHECKOUT", loc, 0, lastValidMs, "MOCK_GPS")
                showGeofenceAlertNotification(
                    title = "⚠️ $shopName — ফেক/মক GPS শনাক্ত হয়েছে",
                    body = "অবৈধ বা নকল GPS ব্যবহার করায় অটো Check-Out ও মালিককে সতর্কবার্তা পাঠানো হয়েছে।"
                )
                prefs.edit().putBoolean(KEY_DUTY_ACTIVE, false).apply()
                if (!isWatch) {
                    stopLocationTracking()
                    mainHandler.removeCallbacks(tickerRunnable)
                    stopServiceForegroundAndSelf()
                }
            }
            return
        }

        prefs.edit()
            .putLong(KEY_LAST_VALID_LOC_MS, nowMs)
            .remove(KEY_GPS_DISABLED_SINCE_MS)
            .apply()

        val shopLat = Double.fromBits(prefs.getLong(KEY_SHOP_LAT_BITS, 0L))
        val shopLng = Double.fromBits(prefs.getLong(KEY_SHOP_LNG_BITS, 0L))
        if (shopLat == 0.0 && shopLng == 0.0) {
            updateStickyNotification()
            return
        }

        val shopName = prefs.getString(KEY_SHOP_NAME, "Shop") ?: "Shop"
        val radiusM = max(5, prefs.getInt(KEY_RADIUS_M, 15))
        val exitBuffer = min(12, max(4, (radiusM * 0.5f).roundToInt()))
        val distM = haversineMeters(loc.latitude, loc.longitude, shopLat, shopLng).roundToInt()

        prefs.edit().putInt(KEY_LAST_DIST_M, distM).apply()

        if (isDuty) {
            consecutiveInsideCount = 0
            if (loc.accuracy > 50f) {
                updateStickyNotification()
                return
            }

            val exitUncertainty = min(25, (loc.accuracy * 0.6f).roundToInt())
            if (distM - exitUncertainty > radiusM + exitBuffer) {
                consecutiveOutsideCount++
                if (consecutiveOutsideCount >= 3) {
                    consecutiveOutsideCount = 0
                    recordPendingEvent("AUTO_CHECKOUT", loc, distM)
                    showGeofenceAlertNotification(
                        title = "$shopName — দোকান থেকে প্রস্থান (${distM}m)",
                        body = "ব্যাকগ্রাউন্ড GPS দ্বারা স্বয়ংক্রিয় Check-Out রেকর্ড হয়েছে।"
                    )
                    if (isWatch) {
                        prefs.edit().putBoolean(KEY_DUTY_ACTIVE, false).apply()
                    } else {
                        prefs.edit().putBoolean(KEY_DUTY_ACTIVE, false).apply()
                        stopLocationTracking()
                        mainHandler.removeCallbacks(tickerRunnable)
                        stopServiceForegroundAndSelf()
                        return
                    }
                }
            } else {
                consecutiveOutsideCount = 0
            }
            updateStickyNotification()
            return
        }

        // Standby arrival watch mode (only active when NOT manually checked out & shop is open)
        consecutiveOutsideCount = 0
        val checkInAllowance = if (loc.accuracy <= 65f) min(20, (loc.accuracy * 0.35f).roundToInt()) else 0
        if (loc.accuracy <= 65f && distM <= radiusM + checkInAllowance) {
            consecutiveInsideCount++
            if (loc.accuracy <= 30f || consecutiveInsideCount >= 2) {
                consecutiveInsideCount = 0
                val nowMs = System.currentTimeMillis()
                recordPendingEvent("AUTO_CHECKIN", loc, distM, nowMs)
                showGeofenceAlertNotification(
                    title = "$shopName — দোকানে প্রবেশ (${distM}m)",
                    body = "ব্যাকগ্রাউন্ড GPS দ্বারা স্বয়ংক্রিয় Check-In শুরু হয়েছে।"
                )
                prefs.edit()
                    .putBoolean(KEY_DUTY_ACTIVE, true)
                    .putLong(KEY_CHECKIN_MS, nowMs)
                    .apply()
            }
        } else {
            consecutiveInsideCount = 0
        }

        updateStickyNotification()
    }

    private fun recordPendingEvent(
        action: String,
        loc: Location,
        distM: Int,
        timestampMs: Long = System.currentTimeMillis(),
        reason: String? = null
    ) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_PENDING_EVENTS, "[]") ?: "[]"
        val arr = try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
        val ev = JSONObject().apply {
            put("action", action)
            put("latitude", loc.latitude)
            put("longitude", loc.longitude)
            put("accuracy", loc.accuracy.roundToInt())
            put("distanceMeters", distM)
            put("timestampMs", timestampMs)
            if (!reason.isNullOrBlank()) {
                put("reason", reason)
            }
        }
        arr.put(ev)
        prefs.edit().putString(KEY_PENDING_EVENTS, arr.toString()).apply()
    }

    private fun recordPendingSystemEvent(
        action: String,
        lat: Double,
        lng: Double,
        timestampMs: Long,
        reason: String
    ) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_PENDING_EVENTS, "[]") ?: "[]"
        val arr = try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
        val ev = JSONObject().apply {
            put("action", action)
            put("latitude", lat)
            put("longitude", lng)
            put("accuracy", 999)
            put("distanceMeters", 0)
            put("timestampMs", timestampMs)
            put("reason", reason)
        }
        arr.put(ev)
        prefs.edit().putString(KEY_PENDING_EVENTS, arr.toString()).apply()
    }

    private fun checkThreeHourFaceDeadline() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_DUTY_ACTIVE, false)) return
        val checkInMs = prefs.getLong(KEY_CHECKIN_MS, 0L)
        if (checkInMs <= 0L) return
        val lastFaceMs = prefs.getLong(KEY_LAST_FACE_VERIFIED_MS, 0L)
        val baselineMs = max(checkInMs, lastFaceMs)
        val now = System.currentTimeMillis()
        val elapsedMs = now - baselineMs

        if (elapsedMs >= FACE_CHECK_LIMIT_MS + FACE_CHECK_GRACE_MS) {
            val freezeCapMs = max(checkInMs + 1000L, min(now, baselineMs + FACE_CHECK_LIMIT_MS))
            recordPendingSystemEvent(
                action = "AUTO_CHECKOUT",
                lat = 0.0,
                lng = 0.0,
                timestampMs = freezeCapMs,
                reason = "INACTIVITY_TIMEOUT"
            )
            prefs.edit()
                .putBoolean(KEY_DUTY_ACTIVE, false)
                .remove(KEY_LAST_FACE_ALERT_MS)
                .apply()
            showFaceAlarmNotification(
                title = "⛔ ডিউটি অটো বন্ধ হয়েছে",
                body = "৩ ঘণ্টা পর লাইভ ফেস যাচাই না করায় আপনার ডিউটি টাইমার স্বয়ংক্রিয়ভাবে বন্ধ করা হয়েছে।"
            )
            return
        }

        if (elapsedMs >= FACE_CHECK_LIMIT_MS) {
            val lastAlertMs = prefs.getLong(KEY_LAST_FACE_ALERT_MS, 0L)
            if (now - lastAlertMs >= 60_000L) {
                prefs.edit().putLong(KEY_LAST_FACE_ALERT_MS, now).apply()
                val remainSec = max(0L, ((baselineMs + FACE_CHECK_LIMIT_MS + FACE_CHECK_GRACE_MS) - now) / 1000L)
                val mins = remainSec / 60L
                val secs = remainSec % 60L
                val leftStr = String.format(java.util.Locale.US, "%d:%02d", mins, secs)
                showFaceAlarmNotification(
                    title = "📸 ফেস যাচাই করুন (৩ ঘণ্টা পূর্ণ) — $leftStr বাকি",
                    body = "একটানা ৩ ঘণ্টা ডিউটি চালু রয়েছে। সময় শেষ হওয়ার আগে লাইভ ফেস যাচাই করুন, নাহলে টাইমার অটো বন্ধ হয়ে যাবে!"
                )
            }
        }
    }

    private fun showFaceAlarmNotification(title: String, body: String) {
        ensureChannels(this)
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            FACE_ALARM_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(this, CHANNEL_FACE_ALARM)
            .setSmallIcon(R.drawable.ic_notif_shop)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setVibrate(ALARM_VIBRATION_PATTERN)
            .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_LIGHTS)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        mgr.notify(FACE_ALARM_NOTIF_ID, notif)
        triggerStrongVibration(this)
    }

    private fun showGeofenceAlertNotification(title: String, body: String) {
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            ALERT_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notif_shop)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVibrate(longArrayOf(0L, 280L, 100L, 280L))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        mgr.notify(ALERT_NOTIF_ID, notif)
    }

    private fun buildStickyNotification(): Notification {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val isDuty = prefs.getBoolean(KEY_DUTY_ACTIVE, false)
        val shopName = prefs.getString(KEY_SHOP_NAME, "SHOP TIME MASTER") ?: "SHOP TIME MASTER"
        val empName = prefs.getString(KEY_EMP_NAME, "Staff") ?: "Staff"
        val checkInMs = prefs.getLong(KEY_CHECKIN_MS, System.currentTimeMillis())
        val customText = prefs.getString(KEY_STATUS_TEXT, "") ?: ""
        val lastDist = prefs.getInt(KEY_LAST_DIST_M, -1)
        val distSuffix = if (lastDist >= 0) " · দূরত্ব: ${lastDist}m" else ""

        val title: String
        val body: String

        if (isDuty) {
            val elapsedMins = max(0L, (System.currentTimeMillis() - checkInMs) / 60_000L)
            val hrs = elapsedMins / 60
            val mins = elapsedMins % 60
            val elapsedStr = String.format(java.util.Locale.US, "%02d:%02d", hrs, mins)
            title = "🟢 ডিউটি চলছে — $shopName"
            body = if (customText.isNotBlank()) {
                "$customText · সময়: $elapsedStr$distSuffix"
            } else {
                "$empName · উপস্থিত ($elapsedStr চলছে)$distSuffix · জিওফেন্স সক্রিয়"
            }
        } else {
            title = "📍 জিওফেন্স সক্রিয় — $shopName"
            body = "$empName · দোকানে এলে স্বয়ংক্রিয় Check-In হবে$distSuffix"
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            STICKY_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_STICKY)
            .setSmallIcon(R.drawable.ic_notif_shop)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(pi)
            .build()
    }

    private fun updateStickyNotification() {
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        mgr.notify(STICKY_NOTIF_ID, buildStickyNotification())
    }

    private fun haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val r = 6371000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLon / 2) * sin(dLon / 2)
        return r * 2.0 * atan2(sqrt(a), sqrt(1.0 - a))
    }
}
