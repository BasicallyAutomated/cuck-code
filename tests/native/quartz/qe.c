/*
 * Real input for the native suite on macOS (tests/native/real-input.ts): Quartz events posted at the HID event
 * tap, which reach WKWebView exactly like a user's mouse and keyboard (trusted events with their default
 * actions), unlike the embedded WebDriver's JavaScript-synthesized ones. The macOS twin of xtest/xt.c, with the
 * same verbs:
 *
 *   clang -O2 -Wall -Wextra -Werror -o <out> tests/native/quartz/qe.c -framework ApplicationServices
 *
 * Usage (in the logged-in GUI session; SSH sessions have no window server):
 *   qe windows                  one line per on-screen normal window: "<id> <width> <height> <x> <y>" (points,
 *                               the frame including the title bar)
 *   qe move X Y                 moves the pointer to screen point X,Y
 *   qe click X Y                moves there, then presses and releases the left button
 *   qe key [shift+]NAME         presses and releases a key; NAME is an X keysym name the suite uses: Tab,
 *                               Return, Escape, space
 *   qe trusted                  exit 0 when the process running it may post events, 2 when not (posts nothing)
 *
 * Posting events needs the Accessibility permission (System Settings > Privacy & Security > Accessibility) for
 * the process responsible for the run (the terminal, or the node binary a LaunchAgent starts). Without it macOS
 * drops the events silently, so move/click/key refuse with exit status 2 instead.
 *
 * Exit status: 0 done, 1 usage error, 2 no permission or no window list.
 */
#include <ApplicationServices/ApplicationServices.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

/* Lets the window server deliver one step before the next. */
static void settle(useconds_t micros) { usleep(micros); }

static int parse_int(const char *text, int *out) {
  char *end = NULL;
  long value = strtol(text, &end, 10);
  if (end == text || *end != '\0' || value < -100000 || value > 100000) return 0;
  *out = (int)value;
  return 1;
}

static int number(CFDictionaryRef info, CFStringRef key, long *out) {
  CFNumberRef value = (CFNumberRef)CFDictionaryGetValue(info, key);
  return value != NULL && CFNumberGetValue(value, kCFNumberLongType, out);
}

static int list_windows(void) {
  CFArrayRef windows = CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
  if (windows == NULL) {
    fprintf(stderr, "qe: no window list (is this the GUI session?)\n");
    return 2;
  }
  for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
    CFDictionaryRef info = (CFDictionaryRef)CFArrayGetValueAtIndex(windows, i);
    long layer = -1, id = 0;
    CGRect rect;
    CFDictionaryRef bounds = (CFDictionaryRef)CFDictionaryGetValue(info, kCGWindowBounds);
    /* Layer 0 holds normal app windows (the menu bar, Dock and status items sit above it). */
    if (!number(info, kCGWindowLayer, &layer) || layer != 0 || !number(info, kCGWindowNumber, &id)) continue;
    if (bounds == NULL || !CGRectMakeWithDictionaryRepresentation(bounds, &rect)) continue;
    printf("0x%lx %d %d %d %d\n", id, (int)rect.size.width, (int)rect.size.height, (int)rect.origin.x,
           (int)rect.origin.y);
  }
  CFRelease(windows);
  return 0;
}

static void post(CGEventRef event) {
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
}

static void pointer(CGEventType type, CGPoint at) {
  CGEventRef event = CGEventCreateMouseEvent(NULL, type, at, kCGMouseButtonLeft);
  if (type != kCGEventMouseMoved) CGEventSetIntegerValueField(event, kCGMouseEventClickState, 1);
  post(event);
}

static void key(CGKeyCode code, bool down, CGEventFlags flags) {
  CGEventRef event = CGEventCreateKeyboardEvent(NULL, code, down);
  CGEventSetFlags(event, flags);
  post(event);
}

/* Virtual key codes (HIToolbox Events.h, ANSI layout) for the keysym names the suite sends. */
static int key_code(const char *name, CGKeyCode *out) {
  static const struct {
    const char *name;
    CGKeyCode code;
  } keys[] = {{"Tab", 48}, {"Return", 36}, {"Escape", 53}, {"space", 49}};
  for (size_t i = 0; i < sizeof keys / sizeof keys[0]; i++) {
    if (strcmp(name, keys[i].name) == 0) {
      *out = keys[i].code;
      return 1;
    }
  }
  return 0;
}

static int press_key(const char *spec) {
  const CGKeyCode shift_key = 56;
  int shift = strncmp(spec, "shift+", 6) == 0;
  const char *name = shift ? spec + 6 : spec;
  CGKeyCode code;
  if (!key_code(name, &code)) {
    fprintf(stderr, "qe: unknown key '%s'\n", name);
    return 1;
  }
  CGEventFlags flags = shift ? kCGEventFlagMaskShift : 0;
  if (shift) key(shift_key, true, flags);
  key(code, true, flags);
  settle(20000);
  key(code, false, flags);
  if (shift) key(shift_key, false, 0);
  settle(20000);
  return 0;
}

static int usage(void) {
  fprintf(stderr, "usage: qe windows | move X Y | click X Y | key [shift+]NAME | trusted\n");
  return 1;
}

int main(int argc, char **argv) {
  if (argc < 2) return usage();
  if (strcmp(argv[1], "windows") == 0 && argc == 2) return list_windows();
  if (strcmp(argv[1], "trusted") == 0 && argc == 2) return AXIsProcessTrusted() ? 0 : 2;
  if (!AXIsProcessTrusted()) {
    fprintf(stderr, "qe: no Accessibility permission for the process running this (System Settings > Privacy & "
                    "Security > Accessibility); macOS would drop the events\n");
    return 2;
  }
  int x = 0, y = 0;
  if ((strcmp(argv[1], "move") == 0 || strcmp(argv[1], "click") == 0) && argc == 4 && parse_int(argv[2], &x) &&
      parse_int(argv[3], &y)) {
    CGPoint at = CGPointMake(x, y);
    pointer(kCGEventMouseMoved, at);
    settle(80000);
    if (strcmp(argv[1], "click") == 0) {
      pointer(kCGEventLeftMouseDown, at);
      settle(40000);
      pointer(kCGEventLeftMouseUp, at);
      settle(40000);
    }
    return 0;
  }
  if (strcmp(argv[1], "key") == 0 && argc == 3) return press_key(argv[2]);
  return usage();
}
