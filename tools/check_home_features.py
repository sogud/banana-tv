#!/usr/bin/env python3
"""Run focused, offline JVM checks. Requires JDK 17 and Android SDK Platform 35."""
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
java_home = Path(os.environ["JAVA_HOME"])
sdk = Path(os.environ["ANDROID_HOME"])
android_jar = sdk / "platforms/android-35/android.jar"
sources = root / "apps/tv/src/main/java/com/sogud/bananatv"
with tempfile.TemporaryDirectory(prefix="banana-home-checks-") as folder:
    files = [sources / name for name in ["AmbientColors.java", "WeatherModel.java", "RemoteKeyPolicy.java"]]
    files.append(root / "tools/HomeFeaturesTest.java")
    subprocess.run([str(java_home / "bin/javac"), "-cp", str(android_jar), "-d", folder, *map(str, files)], check=True)
    subprocess.run([str(java_home / "bin/java"), "-cp", folder, "com.sogud.bananatv.HomeFeaturesTest"], check=True)
