// Адаптация VulkanCapabilities и VulkanDependency, a82ffd63, MovTery, GPL-3.0.
package org.xneon.launcher.core.utils.device

import androidx.annotation.Keep
import org.xneon.launcher.runtime.Log
import java.io.File

@Keep
data class VulkanCapabilities(
    val apiVersionMajor: Int, val apiVersionMinor: Int, val apiVersionPatch: Int,
    val extensions: List<String>, val features: Map<String, Boolean>, val usedCustomDriver: Boolean
) {
    fun missing(version: String): List<String> = buildList {
        if (apiVersionMajor < 1 || apiVersionMajor == 1 && apiVersionMinor < 2) add("Vulkan 1.2")
        val base = version.substringBefore('-').split('.')
        val modern = (base.first().toIntOrNull() ?: 0) > 26 ||
            base.first() == "26" && (base.getOrNull(1)?.toIntOrNull() ?: 0) >= 3
        val required = mutableListOf("VK_KHR_synchronization2", "VK_EXT_vertex_attribute_divisor", "VK_KHR_swapchain",
            "multiDrawIndirect", "samplerAnisotropy", "shaderDrawParameters", "timelineSemaphore", "hostQueryReset",
            "synchronization2", "vertexAttributeInstanceRateDivisor")
        if (modern) required.add("drawIndirectFirstInstance") else {
            required.addAll(listOf("VK_KHR_dynamic_rendering", "VK_KHR_push_descriptor", "dynamicRendering"))
            if (base == listOf("26", "2")) required.add("fillModeNonSolid")
        }
        addAll(required.filter { if (it.startsWith("VK_")) it !in extensions else features[it] != true })
    }
}

@Keep fun interface VulkanLogCallback { fun log(level: String, message: String) }

@Keep object VulkanChecker {
    init {
        System.loadLibrary("vulkan_check")
        nativeSetLogCallback { level, message -> Log.i("Vulkan", "$level: $message") }
    }

    @JvmStatic private external fun nativeSetLogCallback(callback: VulkanLogCallback)
    @JvmStatic private external fun nativeCheckVulkan(custom: Boolean, dir: String?, lib: String?, gpu: String?, cache: String?): VulkanCapabilities?

    fun probe(driver: File?, cache: File): VulkanCapabilities? {
        val temp = cache.resolve("vk-check")
        check(temp.isDirectory || temp.mkdirs())
        return try {
            nativeCheckVulkan(driver != null, driver?.parent, driver?.name, if (driver != null) "adreno" else null, temp.absolutePath)
        } finally { temp.deleteRecursively() }
    }
}
