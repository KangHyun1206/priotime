import { Link } from 'react-router-dom';
import { Pencil, Sparkles } from 'lucide-react';
import './ai-planner.css';

export function CreationTabs({ mode }: { mode: 'manual' | 'ai' }) {
  return (
    <nav className="creation-tabs" aria-label="프로젝트 생성 방식">
      <Link
        to="/app/projects/new"
        className={mode === 'manual' ? 'selected' : ''}
        aria-current={mode === 'manual' ? 'page' : undefined}
      >
        <Pencil size={16} /> 직접 시작
      </Link>
      <Link
        to="/app/projects/new?mode=ai"
        className={mode === 'ai' ? 'selected' : ''}
        aria-current={mode === 'ai' ? 'page' : undefined}
      >
        <Sparkles size={16} /> AI와 시작
      </Link>
    </nav>
  );
}
