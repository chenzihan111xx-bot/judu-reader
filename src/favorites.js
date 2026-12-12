import { actionButton as button } from './sidebar-dialog.js';

const translationFolderTitle = '翻译收藏';

export function createFavorites({ container, dialogs, read, write, onOpen, onRemove, filename, notify }) {
  let { folders, entries, translationFolderId } = read();
  translationFolderId ??= folders.find(folder => folder.title === translationFolderTitle)?.id;
  const expanded = new Set();
  const folderFocus = id => () => container.querySelector('[data-folder="' + CSS.escape(id) + '"] .favorite-folder-menu') ??
    document.getElementById('new-folder');

  function persist() {
    write({ folders, entries, translationFolderId });
    render();
  }

  function newFolder(name) {
    const title = name.trim();
    if (!title) return null;
    const existing = folders.find(folder => folder.title === title);
    if (existing) {
      expanded.add(existing.id);
      render();
      return existing.id;
    }
    const id = 'folder-' + Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-');
    folders = [...folders, { id, title }];
    if (title === translationFolderTitle) translationFolderId ??= id;
    expanded.add(id);
    persist();
    return id;
  }

  function translationFolder() {
    return folders.find(folder => folder.id === translationFolderId) ?? folders.find(folder => folder.title === translationFolderTitle);
  }

  function manageFolder(folder) {
    const form = document.createElement('form');
    const label = document.createElement('label');
    label.htmlFor = 'favorite-rename';
    label.textContent = '收藏夹名称';
    const input = document.createElement('input');
    input.id = label.htmlFor;
    input.value = folder.title;
    input.maxLength = 40;
    input.required = true;
    input.oninput = () => input.setCustomValidity('');
    const actions = document.createElement('div');
    actions.className = 'favorite-manager-actions';
    const remove = button('移除收藏夹', () => {
      const ids = entries.filter(entry => entry.folder === folder.id).map(entry => entry.id);
      const message = ids.length > 0 ? '移除「' + folder.title + '」及其中的 ' + ids.length + ' 项收藏？' :
        '移除「' + folder.title + '」？';
      dialogs.confirmRemoval('移除收藏夹', message, () => {
        folders = folders.filter(item => item.id !== folder.id);
        entries = entries.filter(entry => entry.folder !== folder.id);
        expanded.delete(folder.id);
        if (translationFolderId === folder.id) translationFolderId = undefined;
        persist();
        onRemove(ids, folder.id);
        notify('已移除收藏夹', true);
      });
    });
    remove.className = 'favorite-danger favorite-manager-remove';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = '保存名称';
    save.className = 'favorite-primary';
    actions.append(remove, button('取消', dialogs.close), save);
    form.append(label, input, actions);
    form.onsubmit = event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title || folders.some(item => item.id !== folder.id && item.title === title)) {
        input.setCustomValidity(title ? '已有同名收藏夹。' : '请输入收藏夹名称。');
        input.reportValidity();
        return;
      }
      if (title !== folder.title) {
        if (folder.title === translationFolderTitle || title === translationFolderTitle) translationFolderId ??= folder.id;
        folders = folders.map(item => item.id === folder.id ? { ...item, title } : item);
        persist();
        notify('收藏夹名称已更新', true);
      }
      dialogs.close();
    };
    dialogs.show('管理收藏夹', form, folderFocus(folder.id));
    input.select();
  }

  function removeEntry(entry) {
    const title = entry.definition ? '移除单词卡' : '移除收藏';
    dialogs.confirmRemoval(title, '移除「' + entry.text + '」？', () => {
      entries = entries.filter(item => item.id !== entry.id);
      persist();
      onRemove([entry.id]);
      notify(entry.definition ? '已移除单词卡' : '已移除收藏', true);
    }, folderFocus(entry.folder));
  }

  function render() {
    const scrollTop = container.scrollTop;
    container.replaceChildren();
    for (const folder of folders) {
      const row = document.createElement('div');
      row.className = 'favorite-folder-row';
      row.dataset.folder = folder.id;
      const details = document.createElement('details');
      details.className = 'favorite-folder';
      details.open = expanded.has(folder.id);
      details.addEventListener('toggle', () => {
        if (details.open) expanded.add(folder.id);
        else expanded.delete(folder.id);
      });
      const label = document.createElement('summary');
      label.textContent = folder.title;
      details.append(label);
      for (const entry of entries.filter(entry => entry.folder === folder.id)) {
        if (entry.definition) {
          const card = document.createElement('details');
          card.className = 'favorite-card';
          const term = document.createElement('summary');
          term.textContent = entry.text;
          const definition = document.createElement('p');
          definition.lang = entry.definitionLanguage ?? 'en';
          definition.textContent = entry.definition;
          const source = button('跳回原文', () => onOpen(entry));
          source.title = filename(entry.key) + ' · 第 ' + entry.regions[0].page + ' 页';
          const remove = button('移除', () => removeEntry(entry));
          remove.setAttribute('aria-label', '移除单词卡：' + entry.text);
          const actions = document.createElement('div');
          actions.className = 'favorite-card-actions';
          actions.append(source, remove);
          card.append(term, definition, actions);
          details.append(card);
          continue;
        }
        const link = button(entry.text, () => onOpen(entry));
        link.className = 'favorite-link';
        link.title = entry.text + ' · ' + filename(entry.key) + ' · 第 ' + entry.regions[0].page + ' 页';
        const plain = document.createElement('div');
        plain.className = 'favorite-link-row';
        const remove = button('×', () => removeEntry(entry));
        remove.className = 'favorite-row-action';
        remove.title = '移除收藏';
        remove.setAttribute('aria-label', '移除收藏：' + entry.text);
        plain.append(link, remove);
        details.append(plain);
      }
      const manage = button('…', () => manageFolder(folder));
      manage.className = 'favorite-row-action favorite-folder-menu';
      manage.title = '管理收藏夹';
      manage.setAttribute('aria-label', '管理收藏夹：' + folder.title);
      row.append(details, manage);
      container.append(row);
    }
    container.scrollTop = scrollTop;
  }

  return {
    newFolder, render, translationFolder,
    useTranslationFolder: () => newFolder(translationFolder()?.title ?? translationFolderTitle),
    folders: () => folders,
    readDocument: key => entries.filter(entry => entry.key === key),
    writeDocument(key, favorites) {
      for (const favorite of favorites) {
        if (!entries.some(entry => entry.id === favorite.id)) expanded.add(favorite.folder);
      }
      entries = [...entries.filter(entry => entry.key !== key), ...favorites];
      persist();
    },
  };
}
