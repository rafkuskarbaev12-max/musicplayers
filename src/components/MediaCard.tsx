import type { ReactNode } from 'react';
import { Play } from 'lucide-react';

export interface MediaCardProps {
  title: string;
  subtitle: string;
  artwork: ReactNode;
  onClick: () => void;
  shape?: 'square' | 'circle';
  action?: ReactNode;
}

export function MediaCard({ title, subtitle, artwork, onClick, shape = 'square', action }: MediaCardProps) {
  return <article className={`media-card ${shape === 'circle' ? 'media-card-circle' : ''}`}>
    <button className="media-card-art" onClick={onClick} aria-label={`${title}: ${subtitle}`}>
      {artwork}<span className="media-card-play"><Play size={18} fill="currentColor"/></span>
    </button>
    <div className="media-card-copy"><b title={title}>{title}</b><small title={subtitle}>{subtitle}</small></div>
    {action && <div className="media-card-action">{action}</div>}
  </article>;
}
