import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '../lib/preferences';
import { Button } from './ui';

export function useListLimit(scope: string, pageSize: number) {
    const [page, setPage] = useState({ scope, limit: pageSize });
    if (page.scope !== scope) setPage({ scope, limit: pageSize });
    const limit = page.scope === scope ? page.limit : pageSize;
    return { limit, showMore: () => setPage(current => ({ scope, limit: current.limit + pageSize })) };
}

export function ListMore({ total, limit, onMore }: { total: number; limit: number; onMore: () => void }) {
    const { t } = useI18n();
    if (total <= limit) return null;
    return <div className="list-more"><Button variant="secondary" size="sm" icon={ChevronDown} onClick={onMore}>{t("더 보기")}</Button></div>;
}
