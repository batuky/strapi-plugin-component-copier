const routes = {
  admin: {
    type: 'admin',
    routes: [
      {
        method: 'GET',
        path: '/config',
        handler: 'copier.config',
        config: {
          policies: ['admin::isAuthenticatedAdmin'],
        },
      },
      {
        method: 'POST',
        path: '/copy',
        handler: 'copier.copy',
        config: {
          policies: ['admin::isAuthenticatedAdmin'],
        },
      },
      {
        method: 'POST',
        path: '/resolve',
        handler: 'copier.resolve',
        config: {
          policies: ['admin::isAuthenticatedAdmin'],
        },
      },
    ],
  },
};

export default routes;
