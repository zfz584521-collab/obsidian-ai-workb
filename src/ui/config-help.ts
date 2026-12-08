import { ui } from './tabs';
export function configHelp(container: HTMLElement, zh: string, en: string): void {
    const help = container.createEl('details', { cls: 'ai-workbench-config-help' });
    help.createEl('summary', { text: ui('配置说明与使用方法', 'Configuration and usage') });
    help.createEl('p', { text: ui(zh, en) });
}
