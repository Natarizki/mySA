# SPDX-License-Identifier: MPL-2.0
cmake_minimum_required(VERSION 3.20)
project(mysa_client C)

add_library(mysa_client SHARED src/client.c)
target_include_directories(mysa_client PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../plugin-sdk/include)
set_target_properties(mysa_client PROPERTIES PREFIX "")
