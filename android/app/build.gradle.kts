import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
}

val repository = rootProject.layout.projectDirectory.dir("..")
val releaseInfo = JsonSlurper().parse(repository.file("package.json").asFile) as Map<*, *>
val iconDirectory = layout.buildDirectory.dir("generated/machunIcon")
val portalDirectory = layout.buildDirectory.dir("generated/machunPortal")

android {
    namespace = "com.mak1ma.machun1"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.mak1ma.machun1"
        minSdk = 26
        targetSdk = 36
        versionCode = 5
        versionName = releaseInfo["version"] as String
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The chart archive already contains gzip blocks. Keep it seekable in the APK.
    androidResources.noCompress += "bin"

    sourceSets.named("main") {
        assets.srcDir(repository.dir("dist"))
        assets.srcDir(portalDirectory)
        res.srcDir(iconDirectory)
    }
}

val prepareAppIcon by tasks.registering(Copy::class) {
    from(repository.file("ios/Assets.xcassets/AppIcon.appiconset/AppIcon.png"))
    into(iconDirectory.map { it.dir("drawable-nodpi") })
    rename { "app_icon.png" }
}

tasks.named("preBuild") {
    dependsOn(prepareAppIcon)
    doLast {
        check(repository.file("dist/index.html").asFile.isFile) {
            "缺少工作台资源，请在仓库根目录运行 pnpm build。"
        }
        check(portalDirectory.get().file("portal/portal-adapter.js").asFile.isFile) {
            "缺少日服网页适配器，请在仓库根目录运行 pnpm android:apk。"
        }
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.17.1")
}
