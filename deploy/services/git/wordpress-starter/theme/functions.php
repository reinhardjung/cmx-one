<?php
/**
 * CMX-Website – einziges PHP dieses Themes, Teil der Vorlage (cmx/wordpress-starter). Bleibt unverändert: Gestaltung in
 * theme.json, style.css, templates/ und parts/, Inhalte in content/. CMX One liefert keine anderen PHP-Dateien aus.
 */
defined('ABSPATH') || exit;

add_action('after_setup_theme', function () {
	add_theme_support('editor-styles');
	add_editor_style('style.css');
	remove_theme_support('core-block-patterns');
	add_post_type_support('page', 'excerpt');
});
add_filter('should_load_remote_block_patterns', '__return_false');

add_action('wp_enqueue_scripts', function () {
	wp_enqueue_style('cmx-website', get_stylesheet_uri(), [], (string) filemtime(get_stylesheet_directory() . '/style.css'));
});

// Beschreibung für Suchmaschinen = Auszug der Seite, solange kein SEO-Plugin das übernimmt
add_action('wp_head', function () {
	if (!is_singular() || defined('SEOPRESS_VERSION') || defined('WPSEO_VERSION') || defined('RANK_MATH_VERSION') || defined('AIOSEO_VERSION')) return;
	$text = trim(wp_strip_all_tags((string) get_post_field('post_excerpt', get_queried_object_id())));
	if ($text !== '') printf("<meta name=\"description\" content=\"%s\">\n", esc_attr($text));
}, 1);

// Sprache der Website (content/website.json), auch wenn WordPress dafür keine Sprachdateien hat
add_filter('language_attributes', function ($out) {
	$locale = (string) get_option('cmx_locale', '');
	return is_admin() || $locale === '' ? $out : preg_replace('/lang="[^"]*"/', 'lang="' . esc_attr(str_replace('_', '-', $locale)) . '"', $out);
});
