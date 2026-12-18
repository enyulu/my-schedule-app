// Every confirmed transaction, including undo, produces its own inverse.
export function advanceHistory(history, receipt, direction = 'edit') {
  const { courseChanges, bindingReceipts, bindingGuards } = receipt;
  if (!courseChanges.length && !bindingReceipts.length) return history;
  const entry = { courseChanges, bindingReceipts, bindingGuards };
  const { undo, redo } = history;
  if (direction === 'undo') return { undo: undo.slice(0, -1), redo: [...redo, entry] };
  return { undo: [...undo, entry], redo: direction === 'redo' ? redo.slice(0, -1) : [] };
}

export function historyShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey ||
      !(event.metaKey || event.ctrlKey) || event.key?.toLowerCase() !== 'z') return null;
  if (event.target?.isContentEditable ||
      event.target?.closest?.('input, textarea, select, [role="textbox"], [role="dialog"]')) return null;
  return event.shiftKey ? 'redo' : 'undo';
}
