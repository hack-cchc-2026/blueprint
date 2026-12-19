import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { reveal } from './motion';

export function WorkspaceDialog({
  label,
  children,
  className,
  onDismiss,
}: {
  label: string;
  children: ReactNode;
  className: string;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    const cleanup = reveal(node, 'sheet');
    return () => {
      cleanup();
      node.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'dx-dialog ' + className}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
