package com.iinpublic.app

import android.bluetooth.BluetoothAdapter
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanRecord
import android.os.ParcelUuid
import java.nio.ByteBuffer
import java.util.UUID

/**
 * How the presence beacon looks on the air. It carries 12 bytes: version, 6-byte rotating id, 4-byte
 * room proof, flags (`src/shared/nearby-offline.ts`).
 *
 * MARKED puts them behind a 4-byte mark in the service id, the only form whose filter the phones'
 * Bluetooth chips really apply (BUG-51). The form before it, data next to a fixed service id, can only
 * be asked for as "service data, any content". Android passes that on as "any service data at all", so
 * every watch, tag and earphone around woke the phone: 331 results in 13 s on the PH-1, 34 of them ours.
 * Naming the first byte of the data as well made the PH-1 deaf.
 */
enum class BlePresenceSignal {
    MARKED {
        override fun data(payload: ByteArray): AdvertiseData =
            AdvertiseData.Builder().setIncludeDeviceName(false).addServiceUuid(ParcelUuid(serviceId(payload))).build()
    },

    /** What apps before 1.0.526 listen for. Still sent, no longer searched for; goes with CLEAN-3. */
    SERVICE_DATA {
        override fun data(payload: ByteArray): AdvertiseData =
            AdvertiseData.Builder().setIncludeDeviceName(false).addServiceData(ParcelUuid(DATA_SERVICE_ID), payload).build()
    };

    abstract fun data(payload: ByteArray): AdvertiseData

    companion object {
        private const val PAYLOAD_BYTES = 12
        private const val MARK = 0x7db78a2e
        private val DATA_SERVICE_ID: UUID = UUID.fromString("7db78a2e-30f4-4e86-9fb7-33a318ea7e81")
        /** The search asks for this id, compared only where the mask has ones: the mark. */
        val FILTER_ID = UUID(MARK.toLong() shl 32, 0L)
        val FILTER_MASK = UUID(-1L shl 32, 0L)

        fun serviceId(payload: ByteArray): UUID {
            val bytes = ByteBuffer.allocate(16).putInt(MARK).put(payload.copyOf(PAYLOAD_BYTES))
            bytes.flip()
            return UUID(bytes.long, bytes.long)
        }

        fun payloadOf(serviceId: UUID): ByteArray? {
            if ((serviceId.mostSignificantBits ushr 32).toInt() != MARK) return null
            val bytes = ByteBuffer.allocate(16).putLong(serviceId.mostSignificantBits).putLong(serviceId.leastSignificantBits)
            return bytes.array().copyOfRange(4, 16)
        }

        /** Our beacon in what the radio heard, or null when somebody else sent it. */
        fun read(record: ScanRecord?): ByteArray? = record?.serviceUuids?.firstNotNullOfOrNull { payloadOf(it.uuid) }
            ?: record?.getServiceData(ParcelUuid(DATA_SERVICE_ID))

        fun filter(): ScanFilter =
            ScanFilter.Builder().setServiceUuid(ParcelUuid(FILTER_ID), ParcelUuid(FILTER_MASK)).build()
    }
}

/** Sends one form of the beacon until it is stopped. No API-26 types here: Android 7 loads this file. */
interface BlePresenceAdvertiser {
    interface Events {
        fun running()
        fun failed(reason: String)
        /** An in-place update was refused, so the advertisement was started over. */
        fun restarted(reason: String)
    }
    val active: Boolean
    fun start(adapter: BluetoothAdapter, payload: ByteArray)
    fun update(payload: ByteArray)
    fun stop(adapter: BluetoothAdapter?)
}

/** Android 7: the advertiser is stopped and started again for each new payload. */
class BlePresenceLegacyAdvertiser(
    private val signal: BlePresenceSignal,
    private val events: BlePresenceAdvertiser.Events,
) : BlePresenceAdvertiser {
    private var adapter: BluetoothAdapter? = null
    private var callback: AdvertiseCallback? = null
    private var shown: ByteArray? = null

    override val active: Boolean get() = callback != null

    override fun start(adapter: BluetoothAdapter, payload: ByteArray) {
        stop(adapter)
        val advertiser = adapter.bluetoothLeAdvertiser ?: run { events.failed("advertise:no-advertiser"); return }
        this.adapter = adapter
        shown = payload.copyOf()
        val started = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings) = events.running()
            override fun onStartFailure(errorCode: Int) {
                if (callback !== this) return
                callback = null
                events.failed("advertise:$errorCode")
            }
        }
        callback = started
        advertiser.startAdvertising(
            AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED).setConnectable(false).build(),
            signal.data(payload),
            started,
        )
    }

    override fun update(payload: ByteArray) {
        if (shown?.contentEquals(payload) != true) start(adapter ?: return, payload)
    }

    override fun stop(adapter: BluetoothAdapter?) {
        val running = callback ?: return
        callback = null
        runCatching { (adapter ?: this.adapter)?.bluetoothLeAdvertiser?.stopAdvertising(running) }
    }
}
