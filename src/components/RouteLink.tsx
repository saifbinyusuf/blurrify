import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { isModifiedClick } from '../seo/router';

interface RouteLinkProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  onNavigate: (path: string) => void;
}

export function RouteLink({
  to,
  onNavigate,
  onClick,
  children,
  ...rest
}: RouteLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (isModifiedClick(event)) return;
    event.preventDefault();
    onNavigate(to);
  };

  return (
    <a href={to} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
