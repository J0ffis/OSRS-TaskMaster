package com.osrstaskmaster;

import java.awt.Image;
import java.awt.image.BufferedImage;
import java.util.function.BiConsumer;
import java.util.function.Function;
import javax.swing.ImageIcon;
import javax.swing.JLabel;

/**
 * Where the panel's icons come from: skill icons by name, item icons that load into a label, and
 * game interface sprites by name ("skull" and one per category: "quests", "diaries", ...). Each is
 * empty until the plugin supplies it, and a sprite is null until the game has loaded it.
 */
final class IconSources
{
	private Function<String, BufferedImage> skills = skill -> null;
	private BiConsumer<Integer, JLabel> items = (id, label) -> { };
	private Function<String, BufferedImage> sprites = name -> null;

	void set(Function<String, BufferedImage> skills, BiConsumer<Integer, JLabel> items, Function<String, BufferedImage> sprites)
	{
		this.skills = skills;
		this.items = items;
		this.sprites = sprites;
	}

	BufferedImage skill(String name)
	{
		return skills.apply(name);
	}

	void item(int id, JLabel into)
	{
		items.accept(id, into);
	}

	/** A game sprite scaled to fit a box, keeping its pixels sharp. Null if not loaded. */
	ImageIcon sprite(String name, int max)
	{
		BufferedImage img = sprites.apply(name);
		if (img == null)
		{
			return null;
		}
		double scale = Math.min(1.0, (double) max / Math.max(img.getWidth(), img.getHeight()));
		if (scale >= 1.0)
		{
			return new ImageIcon(img);
		}
		int w = Math.max(1, (int) Math.round(img.getWidth() * scale));
		int h = Math.max(1, (int) Math.round(img.getHeight() * scale));
		return new ImageIcon(img.getScaledInstance(w, h, Image.SCALE_SMOOTH));
	}
}
