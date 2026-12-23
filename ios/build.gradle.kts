plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.sqldelight)
}

kotlin {
    listOf(iosArm64(), iosSimulatorArm64()).forEach {
        it.binaries.framework {
            // 不能和 App 同名，否则 Swift 里 import 到的是 App 自己
            baseName = "ProphetKit"
            isStatic = true
            linkerOpts("-lsqlite3")
        }
    }
    compilerOptions {
        optIn.addAll(
            "androidx.compose.material3.ExperimentalMaterial3Api",
            "androidx.compose.material3.ExperimentalMaterial3ExpressiveApi",
        )
    }
    sourceSets {
        // SQLDelight 的代码生成在 commonMain，界面要用到它。界面源码和安卓共用，见 android/build.gradle.kts
        commonMain {
            kotlin.srcDir("../ui/src")
            dependencies {
                implementation(project(":core"))
                implementation(libs.cmp.foundation)
                implementation(libs.cmp.material3)
                implementation(libs.cmp.lifecycle)
                implementation(libs.coil.compose.ios)
                implementation(libs.coil.ktor)
            }
        }
        iosMain.dependencies {
            implementation(libs.ktor.client.darwin)
            implementation(libs.sqldelight.native)
            implementation(libs.qrcode)
        }
    }
}

sqldelight {
    databases.create("ProphetDb") {
        packageName = "prophet.db"
        srcDirs("../ui/sqldelight")
    }
}
