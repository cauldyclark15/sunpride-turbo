# Non-visit activities in coverage plans (SP-0318)

Setup > Non-visit activities is the office-owned list for Coverage plans > Plan > Non-visit activities.

National office administrators and Super Admin can add a name, rename it, turn it off, or turn it back on. Regional administrators and other roles can read the choices but cannot maintain them. Changes record the person, time, and previous/new name and active state in the audit trail. Concurrent edits must use the current version.

The list starts empty: no Sunpride activities or sample activities are seeded. The office enters its own list. Work-With stays available as the existing special choice, with its named truck; Distributor Specialist approval retains the truck check. The separate store Activities and routines list remains unchanged.

New/changed non-visit activity names must come from the active office list (or Work-With). Both adding and editing a dated activity use a pick-list. A previously saved name remains visible and can be kept after the office renames or turns off that choice, including when copying an approved plan to a revision. Existing signed plans are not rewritten. Position-generated routines keep their existing authoritative names; their names are not inserted into the office list.

The persisted plan still stores the selected name as its snapshot in activity_kind, so existing plan readers and phone contracts do not change. There is no delete operation on this list. Turning off a choice does not remove saved plan activities.
