import type { ButtonHTMLAttributes } from 'react';

const description = 'Preview — unavailable in this frontend milestone';

export function PreviewButton({ className = '', ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onClick'>) {
  return <button type="button" {...props} className={`preview-control ${className}`} disabled title={description} aria-describedby="preview-help" />;
}
