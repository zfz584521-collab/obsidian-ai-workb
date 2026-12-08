import { i18n } from '../i18n';

export function ui(zh: string, en: string): string {
    return i18n.getLanguage() === 'en' ? en : zh;
}

let sequence = 0;

export function renderTabs<T extends string>(
    container: HTMLElement,
    label: string,
    tabs: readonly { id: T; label: string }[],
    selected: T,
    onSelect: (id: T, panel: HTMLElement) => void
): void {
    const prefix = 'ai-workbench-tabs-' + ++sequence;
    const list = container.createDiv({ cls: 'ai-workbench-tabs', attr: { role: 'tablist', 'aria-label': label } });
    const panel = container.createDiv({ cls: 'ai-workbench-panel', attr: { role: 'tabpanel', tabindex: '0' } });
    const buttons: HTMLButtonElement[] = [];
    const select = (index: number, focus = false) => {
        const button = buttons[index];
        buttons.forEach((item, i) => {
            item.setAttribute('aria-selected', String(i === index));
            item.tabIndex = i === index ? 0 : -1;
        });
        panel.setAttribute('aria-labelledby', button.id);
        panel.empty();
        onSelect(tabs[index].id, panel);
        if (focus) button.focus();
    };
    for (const [index, tab] of tabs.entries()) {
        const button = list.createEl('button', {
            text: tab.label,
            attr: { type: 'button', role: 'tab', id: prefix + '-' + tab.id, 'aria-controls': prefix }
        });
        buttons.push(button);
        button.addEventListener('click', () => select(index));
        button.addEventListener('keydown', event => {
            const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            select((next + tabs.length) % tabs.length, true);
        });
    }
    panel.id = prefix;
    select(Math.max(0, tabs.findIndex(tab => tab.id === selected)));
}
