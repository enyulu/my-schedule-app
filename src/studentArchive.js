// Names are suggestions, never a source of course or billing data.
export function studentNameLists(courses, archived, query = '') {
  const hidden = new Set(archived);
  const active = [...new Set(courses.map(course => course.title).filter(Boolean))]
    .filter(name => !hidden.has(name));
  const search = query.toLowerCase();
  return { active, suggestions: active.filter(name => name.toLowerCase().includes(search)) };
}

export function studentArchive(db, appId, uid, { doc, onSnapshot, setDoc, arrayUnion, arrayRemove }) {
  const ref = doc(db, 'artifacts', appId, 'users', uid, 'app_state', 'archived_student_names');
  return {
    listen(onNames, onError) {
      return onSnapshot(ref, snapshot => {
        const names = snapshot.data()?.names ?? [];
        if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) {
          onError(new Error('Invalid student archive'));
          return;
        }
        onNames(names);
      }, onError);
    },
    setArchived(name, archived) {
      return setDoc(ref, { names: archived ? arrayUnion(name) : arrayRemove(name) }, { merge: true });
    },
  };
}
