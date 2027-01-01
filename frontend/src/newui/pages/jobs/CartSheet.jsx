import { Sheet, State } from '../../kit'

export default function CartSheet({ onClose }) {
    return <Sheet title="Cart" onClose={onClose}><State title="The cart is empty" /></Sheet>
}
