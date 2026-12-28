// /market and /market/:role in the normal site layout. No sign-in needed.
import { useParams } from 'react-router-dom'
import Navbar from '../../components/Navbar'
import MarketOverview from './MarketOverview'
import MarketRole from './MarketRole'

export default function PublicMarket() {
    const { role } = useParams()
    return (
        <>
            <Navbar />
            <main className="wrap mk-public">{role ? <MarketRole key={role} base="/market" /> : <MarketOverview base="/market" />}</main>
        </>
    )
}
