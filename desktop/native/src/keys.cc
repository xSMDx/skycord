// Which of these virtual keys are down right now, the mouse's buttons among
// them. Nothing is hooked and nothing is taken from any other program: this
// asks, about exactly the keys it is handed.
//
// Like the rest of the addon it reports facts. Which keys to ask about and
// what a press means are decided in TypeScript (desktop/src/keybindService.ts).
//
// Windows answers "up" while a window of a higher integrity level (an
// administrator's) is in front, so a press there is not seen.
#include <napi.h>

#ifdef _WIN32
#include <windows.h>

namespace {

Napi::Value KeysDown(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsArray()) return env.Null();
  Napi::Array keys = info[0].As<Napi::Array>();
  Napi::Array down = Napi::Array::New(env, keys.Length());
  for (uint32_t i = 0; i < keys.Length(); i++) {
    Napi::Value key = keys[i];
    bool pressed = false;
    if (key.IsNumber()) {
      int vk = key.As<Napi::Number>().Int32Value();
      // The high bit is "down now"; the low bit is shared with every other
      // program asking, so it is not read.
      if (vk > 0 && vk < 255) pressed = (GetAsyncKeyState(vk) & 0x8000) != 0;
    }
    down[i] = Napi::Boolean::New(env, pressed);
  }
  return down;
}

}  // namespace

void RegisterKeys(Napi::Env env, Napi::Object exports) {
  exports.Set("keysDown", Napi::Function::New(env, KeysDown));
}
#endif
