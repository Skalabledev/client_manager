-- Reference data the app expects to exist on a fresh database: the default
-- pipeline funnel and the settings the dashboard reads.
--
-- Stage ids are assigned by the identity column, so they come out 1..6 in
-- the order below on a fresh volume. is_won / is_lost are the flags the
-- dashboard should test against — never match on the stage's name.

\c pipelinestage
INSERT INTO pipeline_stages (name, position, is_won, is_lost) VALUES
    ('Lead',                 1, 0, 0),
    ('Qualifié',             2, 0, 0),
    ('Proposition envoyée',  3, 0, 0),
    ('Négociation',          4, 0, 0),
    ('Gagné',                5, 1, 0),
    ('Perdu',                6, 0, 1);

\c appsetting
INSERT INTO app_settings (key, value) VALUES
    ('relance_threshold_days', '30'),
    ('locale', 'fr-FR'),
    ('currency', 'EUR');
