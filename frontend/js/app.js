import { restoreSession } from './core/auth.js';
import { registerRoute, startRouter } from './core/router.js';

import { render as login } from './pages/login.js';
import { render as dashboard } from './pages/dashboard.js';
import { render as pos } from './pages/pos.js';
import { render as products } from './pages/products.js';
import { render as categories } from './pages/categories.js';
import { render as suppliers } from './pages/suppliers.js';
import { render as inventory } from './pages/inventory.js';
import { render as sales } from './pages/sales.js';
import { render as orders } from './pages/orders.js';
import { render as reports } from './pages/reports.js';
import { render as users } from './pages/users.js';
import { render as profile } from './pages/profile.js';
import { render as settings } from './pages/settings.js';
import { render as notFound } from './pages/notFound.js';

registerRoute('/login', { shell: false, render: login });
registerRoute('/dashboard', { render: dashboard });
registerRoute('/pos', { render: pos });
registerRoute('/products', { render: products });
registerRoute('/categories', { render: categories });
registerRoute('/suppliers', { render: suppliers });
registerRoute('/inventory', { render: inventory });
registerRoute('/sales', { render: sales });
registerRoute('/orders', { roles: ['admin'], render: orders });
registerRoute('/reports', { roles: ['admin'], render: reports });
registerRoute('/users', { roles: ['admin'], render: users });
registerRoute('/profile', { render: profile });
registerRoute('/settings', { roles: ['admin'], render: settings });
registerRoute('/404', { render: notFound });

// Si hay cookie de sesión válida se recupera el perfil antes de la primera
// renderización; si no, el router envía a /login. El JWT nunca se lee desde JS.
await restoreSession();
startRouter();
