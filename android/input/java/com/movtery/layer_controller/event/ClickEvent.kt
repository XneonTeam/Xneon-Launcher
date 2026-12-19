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

package com.movtery.layer_controller.event

import com.movtery.layer_controller.observable.Modifiable
  
/**
 * 按键点击事件
 * @param type 绑定的点击事件类型
 * @param key 事件唯一标识/事件值
 */
 
data class ClickEvent( val type: Type, val key: String
): Modifiable<ClickEvent> {
     
    enum class Type {
        /**
         * 点击触发按键
         */ Key,

        /**
         * 点击触发启动器事件
         */ LauncherEvent,

        /**
         * 点击开关控件层
         */ SwitchLayer,

        /**
         * 点击强制显示控件层
         */ ShowLayer,

        /**
         * 点击强制隐藏控件层
         */ HideLayer,

        /**
         * 点击发送聊天消息
         */ SendText;

        /**
         * 该点击事件类型是否关于控件层
         */
        fun isAboutLayers(): Boolean =
            this == SwitchLayer ||
                    this == ShowLayer ||
                    this == HideLayer
    }

    /**
     * 该点击事件是否关于控件层
     */
    fun isAboutLayers(): Boolean = type.isAboutLayers()

    override fun isModified(other: ClickEvent): Boolean {
        return this.type != other.type ||
                this.key != other.key
    }
}
