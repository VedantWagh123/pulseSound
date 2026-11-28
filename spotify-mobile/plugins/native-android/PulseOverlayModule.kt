package com.spotify.mobileapp

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class PulseOverlayModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        var instance: PulseOverlayModule? = null

        fun sendOverlayClosedEvent() {
            instance?.sendOverlayClosed()
        }
    }

    init {
        instance = this
    }

    override fun getName(): String = "PulseOverlayModule"

    @ReactMethod
    fun canDrawOverlays(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            promise.resolve(Settings.canDrawOverlays(reactContext))
        } else {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun openOverlaySettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + reactContext.packageName)
                ).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                promise.resolve(true)
            } else {
                promise.resolve(true)
            }
        } catch (e: Exception) {
            promise.reject("OVERLAY_SETTINGS_ERROR", e.message)
        }
    }

    @ReactMethod
    fun startOverlayService(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
                promise.reject("PERMISSION_DENIED", "SYSTEM_ALERT_WINDOW permission is required to float over other apps.")
                return
            }

            val serviceIntent = Intent(reactContext, PulseFloatingOverlayService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(serviceIntent)
            } else {
                reactContext.startService(serviceIntent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("START_SERVICE_ERROR", e.message)
        }
    }

    @ReactMethod
    fun stopOverlayService(promise: Promise) {
        try {
            val serviceIntent = Intent(reactContext, PulseFloatingOverlayService::class.java)
            reactContext.stopService(serviceIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STOP_SERVICE_ERROR", e.message)
        }
    }

    @ReactMethod
    fun isOverlayRunning(promise: Promise) {
        promise.resolve(PulseFloatingOverlayService.isServiceRunning)
    }

    @ReactMethod
    fun updateTrackInfo(title: String?, artist: String?, artworkUrl: String?, isPlaying: Boolean?, promise: Promise) {
        try {
            PulseFloatingOverlayService.updateTrackInfo(
                title ?: "Pulse Streamer",
                artist ?: "Streaming audio",
                artworkUrl ?: "",
                isPlaying ?: false
            )
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("UPDATE_TRACK_ERROR", e.message)
        }
    }

    @ReactMethod
    fun updateTrackPlayback(
        title: String?,
        artist: String?,
        artworkUrl: String?,
        isPlaying: Boolean?,
        positionSec: Double?,
        durationSec: Double?,
        queueCount: Double?,
        promise: Promise
    ) {
        try {
            PulseFloatingOverlayService.updateTrackPlayback(
                title ?: "Pulse Streamer",
                artist ?: "Streaming audio",
                artworkUrl ?: "",
                isPlaying ?: false,
                positionSec ?: 0.0,
                durationSec ?: 0.0,
                (queueCount ?: 0.0).toInt()
            )
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("UPDATE_PLAYBACK_ERROR", e.message)
        }
    }

    // Native to JS Event Emission
    fun sendStreamUrl(url: String) {
        try {
            val params = Arguments.createMap().apply {
                putString("url", url)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingStreamUrl", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun sendAddToQueue(url: String) {
        try {
            val params = Arguments.createMap().apply {
                putString("url", url)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingAddToQueue", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun sendPlayPauseToggle() {
        try {
            val params = Arguments.createMap()
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingPlayPauseToggle", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun sendNextTrack() {
        try {
            val params = Arguments.createMap()
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingNextTrack", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun sendSeekTo(positionSec: Double) {
        try {
            val params = Arguments.createMap().apply {
                putDouble("positionSec", positionSec)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingSeekTo", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun sendOverlayClosed() {
        try {
            val params = Arguments.createMap()
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onFloatingOverlayClosed", params)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    // Required by React Native NativeEventEmitter
    @ReactMethod
    fun addListener(type: String?) {}

    @ReactMethod
    fun removeListeners(count: Double?) {}
}
