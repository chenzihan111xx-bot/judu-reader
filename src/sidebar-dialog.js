export function actionButton(text, handleClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.onclick = handleClick;
  return element;
}

export function createSidebarDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'favorite-manager';
  dialog.setAttribute('aria-labelledby', 'favorite-manager-title');
  document.body.append(dialog);
  let opener;
  let fallback;
  let busy = false;

  dialog.addEventListener('close', () => {
    (opener?.isConnected ? opener : fallback?.())?.focus();
  });
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });

  function show(title, content, restoreFocus) {
    if (!dialog.open) {
      opener = document.activeElement;
      fallback = restoreFocus;
    }
    const heading = document.createElement('h2');
    heading.id = 'favorite-manager-title';
    heading.textContent = title;
    dialog.replaceChildren(heading, content);
    if (!dialog.open) dialog.showModal();
  }

  function confirmRemoval(title, message, remove, restoreFocus) {
    const content = document.createElement('div');
    const note = document.createElement('p');
    note.textContent = message;
    const errorMessage = document.createElement('p');
    errorMessage.setAttribute('role', 'alert');
    errorMessage.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'favorite-manager-actions';
    const cancel = actionButton('取消', () => dialog.close());
    const confirm = actionButton('确认移除', async () => {
      busy = true;
      cancel.disabled = true;
      confirm.disabled = true;
      errorMessage.hidden = true;
      try {
        await remove();
        dialog.close();
      } catch (error) {
        errorMessage.textContent = error.message;
        errorMessage.hidden = false;
      } finally {
        busy = false;
        cancel.disabled = false;
        confirm.disabled = false;
      }
    });
    confirm.className = 'favorite-danger';
    actions.append(cancel, confirm);
    content.append(note, errorMessage, actions);
    show(title, content, restoreFocus);
    cancel.focus();
  }

  return { show, confirmRemoval, close: () => dialog.close() };
}
