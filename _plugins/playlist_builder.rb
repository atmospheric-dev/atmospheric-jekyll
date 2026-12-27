module Atmospheric
  # Собирает /playlist-builder.json — компактный справочник для конструктора плейлиста.
  # В него попадают только альбомы с bandcamp_id (плейлист Bandcamp есть в рецензии)
  # и с профилем в sound-profiles.json.
  # Треки берутся из _data/bandcamp-tracks.yml (см. tools/fetch_bandcamp_tracks.py);
  # если их там ещё нет — плеер играет трек через официальный iframe Bandcamp.
  class PlaylistBuilderData < Jekyll::Generator
    safe true
    priority :low

    PROFILE_KEYS = %w[weight melancholy chaos ritual].freeze

    def generate(site)
      profiles = load_json(site.in_source_dir("sound-profiles.json"))
      tracks = site.data["bandcamp-tracks"] || {}
      albums = Array(site.collections["albums"]&.docs)

      rows = []
      albums.each do |a|
        key = File.basename(a.relative_path, ".md")
        bc_id = a.data["bandcamp_id"].to_s.strip
        next if bc_id.empty?

        prof = profiles[key]
        next unless prof

        fetched = tracks[key] || {}
        list = Array(fetched["tracks"]).map do |t|
          {
            "id" => t["id"].to_s,
            "n" => (t["track_num"] || 0).to_i,
            "title" => t["title"].to_s,
            "dur" => (t["duration"] || 0).to_f,
            "src" => t["url"].to_s
          }
        end

        v = prof["v"]
        next unless v.is_a?(Array) && v.size >= 4

        rows << {
          "key" => key,
          "artist" => a.data["artist"].to_s,
          "title" => a.data["title"].to_s,
          "cover" => a.data["cover"].to_s,
          "url" => a.url,
          "artist_url" => a.data["artist_url"].to_s,
          "country" => Array(a.data["country_links"]).map { |c| c["name"] },
          "label" => Array(a.data["label_links"]).map { |l| l["name"] },
          "genres" => Array(a.data["genres"]).map(&:to_s),
          "bandcamp_id" => bc_id,
          "bandcamp_url" => a.data["bandcamp_url"].to_s,
          "v" => PROFILE_KEYS.map { |k| prof[k].to_i },
          "tracks" => list
        }
      end

      rows.sort_by! { |r| r["key"] }

      page = Jekyll::PageWithoutAFile.new(site, site.source, "", "playlist-builder.json")
      page.data["layout"] = nil
      page.data["render_with_liquid"] = false
      page.data["sitemap"] = false
      page.content = JSON.generate(rows)
      site.pages << page
    end

    private

    def load_json(path)
      return {} unless File.file?(path)
      JSON.parse(File.read(path))
    rescue StandardError
      {}
    end
  end
end
