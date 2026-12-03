export interface AdminRouteDefinition {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  handler: string;
  config?: {
    policies?: string[];
  };
}

export interface PluginRoutes {
  admin: {
    type: 'admin';
    routes: AdminRouteDefinition[];
  };
}

const routes: PluginRoutes = {
  admin: {
    type: 'admin',
    routes: [
      {
        method: 'POST',
        path: '/copy',
        handler: 'copier.copy',
        config: {
          policies: ['admin::isAuthenticatedAdmin'],
        },
      },
    ],
  },
};

export default routes;
