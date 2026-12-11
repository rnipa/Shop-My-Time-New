package com.shoptimemaster.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat

class BootAndDutyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (
            action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            val prefs = context.getSharedPreferences(ShopLocationService.PREFS_NAME, Context.MODE_PRIVATE)
            val isDuty = prefs.getBoolean(ShopLocationService.KEY_DUTY_ACTIVE, false)
            val isWatch = prefs.getBoolean(ShopLocationService.KEY_WATCH_CHECKIN, false)
            if (!isDuty && !isWatch) {
                return
            }
            val hasLoc = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasLoc) return

            val svcIntent = Intent(context, ShopLocationService::class.java).apply {
                this.action = if (isDuty) ShopLocationService.ACTION_START else ShopLocationService.ACTION_START_STANDBY
            }
            try {
                ContextCompat.startForegroundService(context, svcIntent)
            } catch (_: Exception) {
            }
        }
    }
}
