import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UrlEditorModal } from './UrlEditorModal';
import type { UrlEditorRequest } from '../utils/urlEditor';

function makeRequest(overrides: Partial<UrlEditorRequest> = {}): UrlEditorRequest {
  return {
    sessionId: 'sess-1',
    mode: 'bookmark',
    badgeLabel: 'Saved URL',
    title: 'Cloud Console',
    initialUrl: 'https://console.cloud.google.com/logs?project=arctic-dev&env=staging#top',
    placeholder: 'https://example.com',
    allowSearchQuery: false,
    primaryActionLabel: 'Save',
    secondaryActionLabel: 'Save & Open',
    selectAllOnOpen: false,
    themeMode: 'dark',
    isSoft: false,
    colorTheme: 'glacier-blue',
    accentColor: '#38bdf8',
    ...overrides
  };
}

describe('UrlEditorModal', () => {
  it('displays full URL without clicking/copying, edits query params live, and submits primary/secondary actions', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();

    render(
      <UrlEditorModal
        request={makeRequest()}
        variant="sidebar"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );

    const textarea = screen.getByLabelText('URL') as HTMLTextAreaElement;
    expect(textarea.value).toBe(
      'https://console.cloud.google.com/logs?project=arctic-dev&env=staging#top'
    );

    // Expand structured query parameter editor
    const paramsBtn = screen.getByRole('button', { name: /Params \(2\)/i });
    fireEvent.click(paramsBtn);

    const param2Val = screen.getByLabelText('Parameter 2 value') as HTMLInputElement;
    expect(param2Val.value).toBe('staging');
    fireEvent.change(param2Val, { target: { value: 'production' } });

    expect(textarea.value).toBe(
      'https://console.cloud.google.com/logs?project=arctic-dev&env=production#top'
    );

    // IME Enter composition is ignored safely
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();

    // Secondary Cmd+Enter submits 'secondary' ("Save & Open")
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith(
      'secondary',
      'https://console.cloud.google.com/logs?project=arctic-dev&env=production#top'
    );
  });

  it('offers Use Current URL when a bound tab has navigated away, validates invalid URLs, and supports Center promotion', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const onPromote = vi.fn();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) }
    });

    render(
      <UrlEditorModal
        request={makeRequest({
          initialUrl: 'https://docs.example.com/v1',
          liveTabUrl: 'https://docs.example.com/v2/guide'
        })}
        variant="sidebar"
        canPromoteToCenterScreen={true}
        onPromoteToCenterScreen={onPromote}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );

    // Click "Use Current URL" -> updates draft and hides the now-redundant banner
    expect(screen.getByText(/Current tab:/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use Current URL' }));
    const textarea = screen.getByLabelText('URL') as HTMLTextAreaElement;
    expect(textarea.value).toBe('https://docs.example.com/v2/guide');
    expect(screen.queryByText(/Current tab:/i)).not.toBeInTheDocument();

    // Copy URL button copies current draft
    fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'https://docs.example.com/v2/guide'
    );

    // Promote to center screen passes current draft
    fireEvent.click(screen.getByRole('button', { name: 'Open in center of screen' }));
    expect(onPromote).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'https://docs.example.com/v2/guide' })
    );

    // Invalid URL shows inline validation error without closing
    fireEvent.change(textarea, { target: { value: 'invalid words' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter a valid URL/i)).toBeInTheDocument();
  });

  it('guards IME composition and supports Cmd+Enter inside query parameter inputs, and hands off center proxy focus on non-textarea controls', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const onOverlayTookFocus = vi.fn();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);

    const { container } = render(
      <UrlEditorModal
        request={makeRequest({
          faviconDataUrl: 'https://unsafe.invalid/favicon.ico'
        })}
        variant="center"
        proxySync={{
          sessionId: 'sess-1',
          value: 'https://console.cloud.google.com/logs?project=arctic-dev&env=staging#top',
          selectionStart: 0,
          selectionEnd: 10,
          proxyActive: true
        }}
        onOverlayTookFocus={onOverlayTookFocus}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );

    // Unsafe non-data:image/ favicon URL is never rendered
    expect(container.querySelector('img')).toBeNull();

    // Focusing/clicking Params button in center mode triggers focus handoff
    const paramsBtn = screen.getByRole('button', { name: /Params \(2\)/i });
    fireEvent.focus(paramsBtn);
    expect(onOverlayTookFocus).toHaveBeenCalledWith(
      expect.objectContaining({
        value: 'https://console.cloud.google.com/logs?project=arctic-dev&env=staging#top'
      })
    );

    fireEvent.click(paramsBtn);
    const param1Val = screen.getByLabelText('Parameter 1 value') as HTMLInputElement;

    // IME Enter inside query param input does not submit form
    fireEvent.keyDown(param1Val, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();

    // Cmd+Enter inside query param input submits secondary action
    fireEvent.keyDown(param1Val, { key: 'Enter', metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith(
      'secondary',
      'https://console.cloud.google.com/logs?project=arctic-dev&env=staging#top'
    );
  });
});
