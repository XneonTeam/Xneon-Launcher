/*
 * Zalith Launcher 2
 * Copyright (C) 2025-2026 MovTery <movtery228@qq.com> and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/gpl-3.0.txt>.
 */

package com.movtery.layer_controller.observable

import com.movtery.layer_controller.data.JoystickDirection
import kotlin.math.*

// Xneon Launcher: расчёт направления из ObservableJoystickData.
fun calculateDirection(
    joystickPosition: Offset,
    backgroundCenter: Offset,
    deadZoneRadius: Float
): JoystickDirection {
    if (joystickPosition == backgroundCenter) {
        return JoystickDirection.None
    }

    val vector = joystickPosition - backgroundCenter
    val distance = sqrt(vector.x * vector.x + vector.y * vector.y)

    //如果距离小于死区半径，认为是无方向
    if (distance < deadZoneRadius) {
        return JoystickDirection.None
    }

    val angle = Math.toDegrees(atan2(vector.y.toDouble(), vector.x.toDouble())).toFloat()

    return when {
        angle >= -22.5f && angle < 22.5f -> JoystickDirection.East
        angle in 22.5f..<67.5f -> JoystickDirection.SouthEast
        angle in 67.5f..<112.5f -> JoystickDirection.South
        angle in 112.5f..<157.5f -> JoystickDirection.SouthWest
        angle >= 157.5f || angle < -157.5f -> JoystickDirection.West
        angle >= -157.5f && angle < -112.5f -> JoystickDirection.NorthWest
        angle >= -112.5f && angle < -67.5f -> JoystickDirection.North
        angle >= -67.5f && angle < -22.5f -> JoystickDirection.NorthEast
        else -> JoystickDirection.None
    }
}
