import { useState } from 'react'
import { CheckCircle, PrimaryButton, ScreenHeader, ScreenLayout } from '../../components/ui'
import { GOOGLE_PRIVACY_URL, PRIVACY_URL, TERMS_URL, YOUTUBE_TERMS_URL } from '../../lib/policy'

interface ConsentScreenProps {
  busy: boolean
  onAgree: () => void
}

function DocumentLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-[var(--color-brand-secondary)] underline">
      {children}
    </a>
  )
}

// 기능을 쓰기 전에 개인정보처리방침과 이용약관에 동의를 받는다(YouTube API 개발자 정책 III.A).
export function ConsentScreen({ busy, onAgree }: ConsentScreenProps) {
  const [agreed, setAgreed] = useState(false)
  return (
    <ScreenLayout>
      <p className="m-0 shrink-0 text-logo text-[var(--color-brand-primary)]">muma</p>
      <ScreenHeader title="시작하기 전에 확인해 주세요" subtitle="muma는 YouTube API 서비스를 사용해 내 YouTube 계정에 플레이리스트를 만들어요." />

      <div className="glass flex flex-1 flex-col gap-[var(--spacing-12)] rounded-[var(--radius-12)] border border-[var(--color-bg-secondary)] bg-[var(--color-glass)] p-[var(--spacing-16)] text-body-small text-[var(--color-text-inverse-2)]">
        <p className="m-0">muma를 쓰면 <DocumentLink href={YOUTUBE_TERMS_URL}>YouTube 서비스 약관</DocumentLink>에도 동의하게 돼요.</p>
        <p className="m-0">Google 계정 정보는 <DocumentLink href={GOOGLE_PRIVACY_URL}>Google 개인정보처리방침</DocumentLink>에 따라 처리돼요.</p>
        <p className="m-0">어떤 정보를 저장하고 어떻게 지우는지는 <DocumentLink href={PRIVACY_URL}>개인정보처리방침</DocumentLink>에서 볼 수 있어요.</p>
        {/* Chrome 웹 스토어 정책상 수집 내용은 처리방침 링크와 별도로 이 화면에서 바로 알려야 한다. */}
        <p className="m-0">서비스 개선을 위해 이용 기록과 앨범 표지가 보이는 화면 기록을 Amplitude에 보내요.</p>
      </div>

      <button
        role="checkbox"
        aria-checked={agreed}
        onClick={() => setAgreed(!agreed)}
        className="flex shrink-0 cursor-pointer items-center gap-[var(--spacing-8)] border-none bg-transparent p-0 text-left"
      >
        <CheckCircle checked={agreed} />
        <span className="text-body-small-bold text-[var(--color-text-inverse)]">
          (필수) 이용약관과 개인정보처리방침에 동의해요
        </span>
      </button>
      <p className="m-0 shrink-0 text-caption text-[var(--color-text-inverse-2)]">
        <DocumentLink href={TERMS_URL}>이용약관</DocumentLink> · <DocumentLink href={PRIVACY_URL}>개인정보처리방침</DocumentLink>
      </p>

      <PrimaryButton disabled={!agreed || busy} onClick={onAgree}>
        동의하고 시작하기
      </PrimaryButton>
    </ScreenLayout>
  )
}
