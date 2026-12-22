// Recordatorio discreto de qué armario se está usando (solo con varios
// armarios; con uno, la pantalla se ve como siempre).

import { DoorClosed } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useClosetIndex } from './ClosetContext';

export function ClosetNote({ what = 'Usa' }: { what?: string }) {
  const { multi, current } = useClosetIndex();
  if (!multi || !current) return null;
  return (
    <p className="closet-note">
      <DoorClosed aria-hidden />
      <span className="grow ellipsis">
        {what} solo «{current.name}»
      </span>
      <Link to="/ajustes/armarios">Cambiar</Link>
    </p>
  );
}
