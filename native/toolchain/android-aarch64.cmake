# SPDX-License-Identifier: MPL-2.0
# Android arm64 build. Point CMAKE_ANDROID_NDK at an NDK, or omit this file on
# Termux where clang already targets Android/arm64 natively.
set(CMAKE_SYSTEM_NAME Android)
set(CMAKE_SYSTEM_PROCESSOR aarch64)
set(CMAKE_ANDROID_ARCH_ABI arm64-v8a)
set(CMAKE_ANDROID_API 24)
set(CMAKE_ANDROID_STL_TYPE c++_static)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
