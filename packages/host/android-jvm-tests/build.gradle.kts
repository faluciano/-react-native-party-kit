// Runs the Android module's server core on a plain JVM.
//
// packages/host/android is an Android library that only builds inside a
// consumer's app. Its `server` package has no Android dependency, so this
// standalone build compiles those sources directly and tests them with real
// sockets: `gradle test` here needs a JDK and nothing else.
plugins {
  kotlin("jvm") version "2.3.21"
}

repositories {
  mavenCentral()
}

kotlin {
  jvmToolchain(17)
}

sourceSets {
  main {
    kotlin.srcDir("../android/src/main/java/com/couchkit/host/server")
  }
}

dependencies {
  testImplementation(kotlin("test"))
}

tasks.test {
  useJUnitPlatform()
  testLogging {
    events("failed")
    showStandardStreams = false
    exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
  }
}
