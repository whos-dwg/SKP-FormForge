# frozen_string_literal: true
# Run only from a fresh folder holding pid.txt, camera.json and chair.skp (a copy of the delivered SKP).
require 'json'
module VRayExport
  extend self
  def file(n)
    File.expand_path(n, __dir__)
  end
  def note(*v)
    File.open(file('export.jsonl'), 'a:UTF-8') { |f| f.puts JSON.generate([Time.now.strftime('%T.%L'), *v]) }
  end
  def run
    raise 'wrong PID' unless File.read(file('pid.txt')).strip == Process.pid.to_s
    m = Sketchup.active_model
    raise 'wrong file' unless File.expand_path(m.path).casecmp?(file('chair.skp'))
    note('vray', defined?(VRay::Context) ? true : false)
    raise 'V-Ray not loaded' unless defined?(VRay::Context)
    m.start_operation('studio', true)
    floor = m.entities.add_group
    s = 4000.mm
    face = floor.entities.add_face([-s, -s, -0.6.mm], [s, -s, -0.6.mm], [s, s, -0.6.mm], [-s, s, -0.6.mm])
    face.reverse! if face.normal.z < 0
    mat = m.materials.add('Studio floor')
    mat.color = Sketchup::Color.new(186, 180, 170)
    face.material = mat
    m.commit_operation
    m.shadow_info['ShadowTime'] = Time.gm(2026, 6, 20, 10, 30)
    # The camera solved from the maker's photo (photo_match.py convention); the off-centre
    # principal point becomes a small turn of the view.
    cfg = JSON.parse(File.read(file('camera.json')))
    az, el, dist, f, cx, cy = cfg['camera']
    k = cfg['scale']
    d = [-Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), -Math.sin(el)]
    r = [Math.cos(az), Math.sin(az), 0.0]
    u = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]]
    eye = [0, 1, 2].map { |i| k * ([0, 0, 400][i] - d[i] * dist) }
    aim = [0, 1, 2].map { |i| eye[i] + (d[i] * f + r[i] * (750 - cx) - u[i] * (750 - cy)) * k * dist / f }
    cam = Sketchup::Camera.new(eye.map(&:mm), aim.map(&:mm), [0, 0, 1], true)
    cam.aspect_ratio = 1.0
    cam.fov = 2 * Math.atan(750.0 / f) * 180 / Math::PI
    m.active_view.camera = cam
    UI.start_timer(3, false) do
      begin
        VRay::Context.active
        VRay::Command.export_vrscene(path: file('chair.vrscene'))
        note('exported', File.size?(file('chair.vrscene')))
      rescue Exception => e
        note('failure', e.class.name, e.message[0, 300], e.backtrace.first(4))
      ensure
        finish(m)
      end
    end
  rescue Exception => e
    note('failure', e.class.name, e.message[0, 300])
    finish(Sketchup.active_model)
  end
  def finish(m)
    # The model is our own copy; saving it means quitting asks nothing.
    m.save(file('chair.skp')) if File.expand_path(m.path).casecmp?(file('chair.skp'))
    note('done')
    Sketchup.quit
  end
end
UI.start_timer(12, false) { VRayExport.run }
