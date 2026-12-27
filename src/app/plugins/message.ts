/** A message as a message action receives it (the bridge strips `text` unless the plugin declared `messages.read`). */
export interface PluginMessageRef {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
}
