/*
 * A file manager's drag, for the native suite on Linux (tests/native/real-input.ts › realDropFiles): a small GTK 3
 * window that drags the given files as `text/uri-list`, exactly as Nautilus (GTK 3) offers a selection of files. The
 * XTest helper (./xt.c `drag`) presses on it and releases over the app, so the drop arrives through X11's XDND and
 * WebKitGTK like a person's. Built next to xt.c by docker/lib/builder.sh e2e_linux and docker/lib/flatpak.sh el9:
 *
 *   gcc -O2 -Wall -Wextra -Werror -o <out> tests/native/xtest/dragsrc.c $(pkg-config --cflags --libs gtk+-3.0)
 *
 * Usage (DISPLAY from xvfb-run):
 *   dragsrc X Y FILE...    maps a 120×80 window at X,Y; prints "ready" once it is on screen, "dragged <n>" each time
 *                          a drop target took the data, and runs until it is killed
 *
 * Exit status: 1 usage error or a file that is not there, 2 no display.
 */
#include <gtk/gtk.h>
#include <stdio.h>
#include <stdlib.h>

static gchar **uris = NULL;
static int handed = 0;

static void on_drag_data_get(GtkWidget *widget, GdkDragContext *context, GtkSelectionData *data, guint info,
                             guint time, gpointer user) {
  (void)widget;
  (void)context;
  (void)info;
  (void)time;
  (void)user;
  gtk_selection_data_set_uris(data, uris);
  printf("dragged %d\n", ++handed);
  fflush(stdout);
}

static gboolean on_mapped(GtkWidget *widget, GdkEvent *event, gpointer user) {
  (void)widget;
  (void)event;
  (void)user;
  printf("ready\n");
  fflush(stdout);
  return FALSE;
}

int main(int argc, char **argv) {
  if (argc < 4) {
    fprintf(stderr, "usage: dragsrc X Y FILE...\n");
    return 1;
  }
  if (!gtk_init_check(&argc, &argv)) {
    fprintf(stderr, "dragsrc: cannot open the display\n");
    return 2;
  }
  int x = atoi(argv[1]), y = atoi(argv[2]);
  uris = g_new0(gchar *, (gsize)argc - 2);
  for (int i = 3; i < argc; i++) {
    if (!g_file_test(argv[i], G_FILE_TEST_IS_REGULAR)) {
      fprintf(stderr, "dragsrc: not a file: %s\n", argv[i]);
      return 1;
    }
    GFile *file = g_file_new_for_commandline_arg(argv[i]);
    uris[i - 3] = g_file_get_uri(file);
    g_object_unref(file);
  }

  GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_decorated(GTK_WINDOW(window), FALSE);
  gtk_window_set_default_size(GTK_WINDOW(window), 120, 80);
  gtk_window_move(GTK_WINDOW(window), x, y);
  GtkWidget *area = gtk_event_box_new();
  gtk_container_add(GTK_CONTAINER(area), gtk_label_new("files"));
  gtk_container_add(GTK_CONTAINER(window), area);

  GtkTargetList *targets = gtk_target_list_new(NULL, 0);
  gtk_target_list_add_uri_targets(targets, 0);
  gtk_drag_source_set(area, GDK_BUTTON1_MASK, NULL, 0, GDK_ACTION_COPY);
  gtk_drag_source_set_target_list(area, targets);
  gtk_target_list_unref(targets);
  g_signal_connect(area, "drag-data-get", G_CALLBACK(on_drag_data_get), NULL);
  g_signal_connect(window, "map-event", G_CALLBACK(on_mapped), NULL);
  g_signal_connect(window, "destroy", G_CALLBACK(gtk_main_quit), NULL);

  gtk_widget_show_all(window);
  gtk_main();
  g_strfreev(uris);
  return 0;
}
