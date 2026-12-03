plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// ভার্সন আসে android/version.txt থেকে (যেমন 1.0.0)
val appVersion = rootProject.file("version.txt").readText().trim()
val vParts = appVersion.split(".").map { it.toIntOrNull() ?: 0 }
val appVersionCode = vParts.getOrElse(0) { 0 } * 10000 + vParts.getOrElse(1) { 0 } * 100 + vParts.getOrElse(2) { 0 }

android {
    namespace = "com.ittihadulummah.browser"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ittihadulummah.browser"
        minSdk = 24
        targetSdk = 34
        versionCode = appVersionCode
        versionName = appVersion
    }

    // সব আপডেট একই চাবিতে সই হতে হবে — চাবি থাকে GitHub Secrets-এ
    signingConfigs {
        create("release") {
            storeFile = file("release.jks")
            storePassword = System.getenv("KEYSTORE_PASSWORD")
            keyAlias = System.getenv("KEY_ALIAS")
            keyPassword = System.getenv("KEY_PASSWORD")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
