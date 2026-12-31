package com.iinpublic.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.UUID

class BlePresenceSignalTest {
    private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    /** What the chip does with an id and a mask. */
    private fun passes(id: UUID): Boolean =
        id.mostSignificantBits and BlePresenceSignal.FILTER_MASK.mostSignificantBits == BlePresenceSignal.FILTER_ID.mostSignificantBits &&
            id.leastSignificantBits and BlePresenceSignal.FILTER_MASK.leastSignificantBits == BlePresenceSignal.FILTER_ID.leastSignificantBits

    @Test
    fun theWholeBeaconFitsBehindTheMark() {
        for (hex in listOf("03aabbccddeeff0102030416", "000000000000000000000000", "ffffffffffffffffffffffff", "0380808080807f7f7f7f80ff")) {
            val id = BlePresenceSignal.serviceId(bytes(hex))
            assertEquals("7db78a2e" + hex, id.toString().replace("-", ""))
            assertArrayEquals(bytes(hex), BlePresenceSignal.payloadOf(id))
            assertEquals(true, passes(id))
        }
    }

    @Test
    fun othersNeitherPassTheFilterNorReadAsABeacon() {
        // Heart rate, Eddystone, an exposure notice, and one bit off our mark.
        for (text in listOf("0000180d-0000-1000-8000-00805f9b34fb", "0000feaa-0000-1000-8000-00805f9b34fb",
            "0000fd6f-0000-1000-8000-00805f9b34fb", "7db78a2f-0000-0000-0000-000000000000")) {
            assertEquals(false, passes(UUID.fromString(text)))
            assertNull(BlePresenceSignal.payloadOf(UUID.fromString(text)))
        }
    }
}
