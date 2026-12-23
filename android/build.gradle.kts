import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.sqldelight)
    alias(libs.plugins.roborazzi)
}

android {
    namespace = "prophet.android"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.nmcu2780.prophet"
        minSdk = 26
        targetSdk = 36
        versionCode = 20000
        versionName = "2.0.0"
    }
    // 有 keystore.properties 就用正式签名，没有就用调试签名，保证打出来的包能装
    val signing = rootProject.file("keystore.properties").takeIf { it.exists() }?.let { f ->
        val p = Properties().apply { f.inputStream().use(::load) }
        signingConfigs.create("release") {
            storeFile = rootProject.file(p.getProperty("storeFile"))
            storePassword = p.getProperty("storePassword")
            keyAlias = p.getProperty("keyAlias")
            keyPassword = p.getProperty("keyPassword")
        }
    } ?: signingConfigs.getByName("debug")
    buildTypes {
        release {
            signingConfig = signing
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
    // 和 iOS 共用的界面。两边的 Compose 版本要求不一样，所以共用源码，各自编译
    sourceSets["main"].kotlin.directories += "../ui/src"
    packaging { resources.excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/versions/9/OSGI-INF/MANIFEST.MF") }
    testOptions { unitTests.isIncludeAndroidResources = true }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
        optIn.addAll(
            "androidx.compose.material3.ExperimentalMaterial3Api",
            "androidx.compose.material3.ExperimentalMaterial3ExpressiveApi",
        )
    }
}

sqldelight {
    databases.create("ProphetDb") {
        packageName = "prophet.db"
        srcDirs("../ui/sqldelight")
    }
}

dependencies {
    implementation(project(":core"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.androidx.core)
    implementation(libs.lifecycle.compose)
    implementation(libs.savedstate)
    implementation(libs.coroutines.android)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.sqldelight.android)
    implementation(libs.zxing)
    implementation(libs.coil.compose)
    implementation(libs.coil.okhttp)

    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.ktor.client.mock)
    testImplementation(libs.robolectric)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.compose.ui.test)
    debugImplementation(libs.compose.ui.test.manifest)
}
