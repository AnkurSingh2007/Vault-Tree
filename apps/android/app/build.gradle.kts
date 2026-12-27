plugins { id("com.android.application"); id("org.jetbrains.kotlin.android"); id("org.jetbrains.kotlin.plugin.compose") }
val endpoint = providers.gradleProperty("vaultApiUrl").orNull
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
android {
    namespace = "net.vaulttree.nativeapp"
    compileSdk = 35
    buildToolsVersion = "35.0.0"
    defaultConfig {
        applicationId = "net.vaulttree.nativeapp"; minSdk = 26; targetSdk = 35
        versionCode = 1; versionName = "0.1.0-native-qa"
    }
    buildTypes {
        debug { applicationIdSuffix=".qa"; buildConfigField("String","API_URL",quoted(endpoint ?: "http://10.0.2.2:8787")) }
        release { buildConfigField("String","API_URL",quoted(endpoint ?: "")); isMinifyEnabled = false }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility=JavaVersion.VERSION_17; targetCompatibility=JavaVersion.VERSION_17 }
    packaging { resources.excludes += setOf("META-INF/DEPENDENCIES","META-INF/NOTICE*","META-INF/LICENSE*") }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
tasks.configureEach {
    if (name in listOf("assembleRelease","bundleRelease","packageRelease")) doFirst {
        require(endpoint?.startsWith("https://")==true) { "Set approved TLS endpoint using -PvaultApiUrl=https://..." }
    }
}
dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.bouncycastle:bcprov-jdk15to18:1.80")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
