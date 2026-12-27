/*
 * Real X11 input for the native suite on Linux (tests/native/real-input.ts): XTest events under Xvfb, which
 * reach WebKitGTK exactly like a user's mouse and keyboard (trusted events with their default actions),
 * unlike the embedded WebDriver's JavaScript-synthesized ones. Built by docker/lib/builder.sh e2e_linux:
 *
 *   gcc -O2 -Wall -Wextra -Werror -o <out> tests/native/xtest/xt.c -lXtst -lX11
 *
 * Usage (DISPLAY from xvfb-run):
 *   xt windows                  one line per viewable top-level window: "<id> <width> <height> <x> <y>"
 *   xt move X Y                 moves the pointer to screen point X,Y
 *   xt click X Y                moves there, then presses and releases button 1
 *   xt rclick X Y               moves there, then presses and releases button 3 (a right-click)
 *   xt drag X1 Y1 X2 Y2         presses button 1 at X1,Y1, moves to X2,Y2 in small steps, holds there while the
 *                               drop target answers (XDND), then releases: a real drag and drop between windows
 *   xt key [shift+]KEYSYM       presses and releases a key (X keysym name: Tab, Return, Escape, a, ...)
 *
 * Exit status: 0 done, 1 usage error, 2 no display or no XTest extension.
 */
#include <X11/Xlib.h>
#include <X11/extensions/XTest.h>
#include <X11/keysym.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

/* Lets the server deliver one step before the next (a press right after a motion can be misrouted). */
static void settle(Display *display, useconds_t micros) {
  XSync(display, False);
  usleep(micros);
}

static int parse_int(const char *text, int *out) {
  char *end = NULL;
  long value = strtol(text, &end, 10);
  if (end == text || *end != '\0' || value < -100000 || value > 100000) return 0;
  *out = (int)value;
  return 1;
}

static int list_windows(Display *display) {
  Window root = DefaultRootWindow(display), root_return, parent;
  Window *children = NULL;
  unsigned int count = 0;
  if (!XQueryTree(display, root, &root_return, &parent, &children, &count)) return 2;
  for (unsigned int i = 0; i < count; i++) {
    XWindowAttributes attributes;
    if (XGetWindowAttributes(display, children[i], &attributes) && attributes.map_state == IsViewable &&
        attributes.class == InputOutput) {
      printf("0x%lx %d %d %d %d\n", children[i], attributes.width, attributes.height, attributes.x,
             attributes.y);
    }
  }
  if (children != NULL) XFree(children);
  return 0;
}

static int press_key(Display *display, const char *spec) {
  int shift = strncmp(spec, "shift+", 6) == 0;
  const char *name = shift ? spec + 6 : spec;
  KeySym keysym = XStringToKeysym(name);
  if (keysym == NoSymbol) {
    fprintf(stderr, "xt: unknown keysym '%s'\n", name);
    return 1;
  }
  KeyCode key = XKeysymToKeycode(display, keysym);
  KeyCode shift_key = XKeysymToKeycode(display, XK_Shift_L);
  if (key == 0 || (shift && shift_key == 0)) {
    fprintf(stderr, "xt: no keycode for '%s'\n", spec);
    return 1;
  }
  if (shift) XTestFakeKeyEvent(display, shift_key, True, CurrentTime);
  XTestFakeKeyEvent(display, key, True, CurrentTime);
  settle(display, 20000);
  XTestFakeKeyEvent(display, key, False, CurrentTime);
  if (shift) XTestFakeKeyEvent(display, shift_key, False, CurrentTime);
  settle(display, 0);
  return 0;
}

/* A pointer drag: past GTK's drag threshold at once, then on to the target, where it lingers (the target asks the
 * source for the data while the pointer is over it, then accepts) before the release drops. */
static void drag(Display *display, int x1, int y1, int x2, int y2) {
  const int steps = 24;
  XTestFakeMotionEvent(display, -1, x1, y1, CurrentTime);
  settle(display, 120000);
  XTestFakeButtonEvent(display, 1, True, CurrentTime);
  settle(display, 120000);
  for (int i = 1; i <= steps; i++) {
    XTestFakeMotionEvent(display, -1, x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, CurrentTime);
    settle(display, 40000);
  }
  for (int i = 0; i < 20; i++) {
    XTestFakeMotionEvent(display, -1, x2 + (i % 2), y2, CurrentTime);
    settle(display, 60000);
  }
  XTestFakeButtonEvent(display, 1, False, CurrentTime);
  settle(display, 300000);
}

#define USAGE "usage: xt windows | move X Y | click X Y | rclick X Y | drag X1 Y1 X2 Y2 | key [shift+]KEYSYM\n"

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, USAGE);
    return 1;
  }
  Display *display = XOpenDisplay(NULL);
  if (display == NULL) {
    fprintf(stderr, "xt: cannot open display '%s'\n", getenv("DISPLAY") ? getenv("DISPLAY") : "");
    return 2;
  }
  int event_base, error_base, major, minor;
  if (!XTestQueryExtension(display, &event_base, &error_base, &major, &minor)) {
    fprintf(stderr, "xt: the X server has no XTest extension\n");
    XCloseDisplay(display);
    return 2;
  }

  int status = 1;
  int x = 0, y = 0, x2 = 0, y2 = 0;
  if (strcmp(argv[1], "windows") == 0 && argc == 2) {
    status = list_windows(display);
  } else if ((strcmp(argv[1], "move") == 0 || strcmp(argv[1], "click") == 0 || strcmp(argv[1], "rclick") == 0) &&
             argc == 4 && parse_int(argv[2], &x) && parse_int(argv[3], &y)) {
    XTestFakeMotionEvent(display, -1, x, y, CurrentTime);
    settle(display, 80000);
    if (strcmp(argv[1], "move") != 0) {
      unsigned int button = strcmp(argv[1], "rclick") == 0 ? 3 : 1;
      XTestFakeButtonEvent(display, button, True, CurrentTime);
      settle(display, 40000);
      XTestFakeButtonEvent(display, button, False, CurrentTime);
      settle(display, 0);
    }
    status = 0;
  } else if (strcmp(argv[1], "drag") == 0 && argc == 6 && parse_int(argv[2], &x) && parse_int(argv[3], &y) &&
             parse_int(argv[4], &x2) && parse_int(argv[5], &y2)) {
    drag(display, x, y, x2, y2);
    status = 0;
  } else if (strcmp(argv[1], "key") == 0 && argc == 3) {
    status = press_key(display, argv[2]);
  } else {
    fprintf(stderr, USAGE);
  }
  XCloseDisplay(display);
  return status;
}
