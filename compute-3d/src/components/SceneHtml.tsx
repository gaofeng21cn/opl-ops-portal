import type { ComponentProps } from 'react';
import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';

/**
 * Waits until R3F's pointer-event target (`events.connected`) is attached before
 * mounting Drei's `<Html>`, preventing Drei's `[target, transform]` layout effect
 * from recreating an empty React root on the first mounted label.
 */
export function SceneHtml(props: ComponentProps<typeof Html>) {
  const connected = useThree((s) => Boolean(s.events.connected));
  if (!connected) return null;
  return <Html {...props} />;
}
