{
  "targets": [
    {
      "target_name": "skycord_audio_capture",
      "sources": [ "src/capture.cc", "src/keys.cc" ],
      "include_dirs": [ "<!@(node -p \"require('node-addon-api').include\")" ],
      "defines": [ "NAPI_DISABLE_CPP_EXCEPTIONS", "NOMINMAX", "UNICODE", "_UNICODE" ],
      "conditions": [
        [ "OS=='win'", {
          "libraries": [ "-lmmdevapi.lib", "-lole32.lib", "-luser32.lib" ],
          "msvs_settings": {
            "VCCLCompilerTool": { "ExceptionHandling": 1 }
          }
        } ]
      ]
    }
  ]
}
