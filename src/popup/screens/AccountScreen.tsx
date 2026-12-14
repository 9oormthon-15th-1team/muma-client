import { PrimaryButton, ScreenLayout, ScreenHeader } from '../../components/ui'

interface AccountScreenProps {
  busy: boolean
  onBack: () => void
  onDisconnect: () => void
  onLogout: () => void
  onDelete: () => void
}

export function AccountScreen({ busy, onBack, onDisconnect, onLogout, onDelete }: AccountScreenProps) {
  return (
    <ScreenLayout onBack={onBack}>
      <ScreenHeader title="계정 관리" subtitle="연결과 저장된 내역을 관리해요." />
      <div className="glass flex shrink-0 flex-col gap-[var(--spacing-8)] rounded-[var(--radius-12)] border border-[var(--color-bg-secondary)] bg-[var(--color-glass)] p-[var(--spacing-16)] text-body-small text-[var(--color-text-inverse-2)]">
        <p className="m-0">작업 내역은 30일 동안 보관해요.</p>
        <p className="m-0">서버가 재시작되거나 인증이 만료되면 Google을 다시 연결해야 해요.</p>
        <p className="m-0">계정을 삭제해도 YouTube Music에 만든 목록은 남아 있어요.</p>
      </div>
      <div className="flex-1" />
      <div className="flex shrink-0 flex-col gap-[var(--spacing-12)]">
        <PrimaryButton variant="outline" disabled={busy} onClick={onDisconnect}>YouTube 연결 해제</PrimaryButton>
        <PrimaryButton variant="outline" disabled={busy} onClick={onLogout}>로그아웃</PrimaryButton>
        <PrimaryButton variant="outline" disabled={busy} onClick={onDelete}>계정과 내역 삭제</PrimaryButton>
      </div>
    </ScreenLayout>
  )
}
